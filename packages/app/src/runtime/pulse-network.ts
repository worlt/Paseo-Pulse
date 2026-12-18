import type { WebSocketFactory } from "@getpaseo/client/internal/daemon-client-transport-types";
import { isPulseAndroid } from "@/constants/build-profile";
import type { HostConnection, HostProfile } from "@/types/host-connection";
import {
  buildDaemonWebSocketUrl,
  shouldUseTlsForDefaultHostedRelay,
} from "@/utils/daemon-endpoints";
import { pulseNetwork } from "./pulse-network-native";

export class PulseNetworkError extends Error {
  constructor() {
    super(
      "请使用 TLS，或在原主机的连接列表中重新确认局域网地址。 Use TLS or confirm the LAN address in the host’s connection list.",
    );
  }
}

export interface LanApproval {
  endpoint: string;
  network: string;
  serverId: string | null;
}

// Never restored from host profiles, incoming links or device backups.
const approvals = new Map<string, LanApproval>();
let pending: LanApproval | null = null;

function localNetwork(endpoint: string): string | null {
  const match = /^(\d{1,3}(?:\.\d{1,3}){3}|\[[\da-f:]+\]):([1-9]\d{0,4})$/i.exec(endpoint);
  if (!match || Number(match[2]) > 65535) return null;
  const address = match[1]!;
  if (address.startsWith("[")) {
    if (!/^\[f[cd][a-f\d]{2}:/i.test(address) && address !== "[::1]") return null;
  } else {
    const octets = address.split(".").map(Number);
    if (octets.some((n) => n > 255) || octets.join(".") !== address) return null;
    const [a, b] = octets;
    if (!(a === 10 || a === 127 || (a === 172 && b! >= 16 && b! <= 31) || (a === 192 && b === 168)))
      return null;
  }
  try {
    return (
      pulseNetwork()?.networkFor(address.startsWith("[") ? address.slice(1, -1) : address) ?? null
    );
  } catch {
    return null;
  }
}

export async function confirmLan(
  endpoint: string,
  ask: (address: string) => Promise<boolean>,
): Promise<LanApproval | null> {
  pending = null;
  approvals.delete(endpoint);
  const network = localNetwork(endpoint);
  if (!network) throw new PulseNetworkError();
  const approval = { endpoint, network, serverId: null };
  pending = approval;
  if (!(await ask(endpoint)) || pending !== approval) {
    if (pending === approval) pending = null;
    return null;
  }
  if (localNetwork(endpoint) !== network) {
    pending = null;
    throw new PulseNetworkError();
  }
  return approval;
}

export function bindLan(approval: LanApproval, serverId: string): void {
  if (pending !== approval || !serverId || localNetwork(approval.endpoint) !== approval.network)
    throw new PulseNetworkError();
  pending = null;
  revokeHostLan(serverId);
  approval.serverId = serverId;
  approvals.set(approval.endpoint, approval);
}

export function discardLan(approval: LanApproval): void {
  if (pending === approval) pending = null;
  if (approvals.get(approval.endpoint) === approval) approvals.delete(approval.endpoint);
}

export async function reconfirmLan(
  host: HostProfile,
  connection: HostConnection,
  getHosts: () => HostProfile[],
  ask: (address: string) => Promise<boolean>,
) {
  if (!isPulseAndroid || connection.type !== "directTcp" || connection.useTls) return false;
  const endpoint = connection.endpoint;
  const valid = () =>
    getHosts().includes(host) &&
    host.connections.includes(connection) &&
    connection.endpoint === endpoint &&
    !connection.useTls;
  if (!valid()) return false;
  const approval = await confirmLan(endpoint, ask);
  if (!approval) return false;
  if (!valid()) {
    discardLan(approval);
    return false;
  }
  bindLan(approval, host.serverId);
  return true;
}

export function revokeHostLan(serverId: string): void {
  for (const approval of approvals.values()) {
    if (approval.serverId === serverId) discardLan(approval);
  }
}

export function reconcileLan(hosts: HostProfile[]): void {
  for (const approval of approvals.values()) {
    const host = hosts.find((candidate) => candidate.serverId === approval.serverId);
    if (
      !host?.connections.some(
        (c) => c.type === "directTcp" && !c.useTls && c.endpoint === approval.endpoint,
      )
    )
      discardLan(approval);
  }
}

export function checkPulseConnection(
  connection: HostConnection,
  serverId?: string | null,
  first?: LanApproval,
): LanApproval | undefined {
  if (!isPulseAndroid) return;
  if (first && (connection.type !== "directTcp" || connection.useTls))
    throw new PulseNetworkError();
  if (connection.type === "routed") return;
  if (connection.type === "relay") {
    if (!(connection.useTls ?? shouldUseTlsForDefaultHostedRelay(connection.relayEndpoint)))
      throw new PulseNetworkError();
    return;
  }
  if (connection.type !== "directTcp") throw new PulseNetworkError();
  if (connection.useTls) return;
  const approval = first ?? approvals.get(connection.endpoint);
  if (!approval || approval.endpoint !== connection.endpoint) throw new PulseNetworkError();
  if (first ? pending !== first : !serverId || approval.serverId !== serverId)
    throw new PulseNetworkError();
  if (localNetwork(connection.endpoint) !== approval.network) {
    discardLan(approval);
    throw new PulseNetworkError();
  }
  return approval;
}

export function pulseDenial(
  connection: HostConnection,
  serverId: string,
  error: unknown,
): PulseNetworkError | null {
  if (error instanceof PulseNetworkError) return error;
  if (!isPulseAndroid || connection.type !== "directTcp" || connection.useTls) return null;
  const approval = approvals.get(connection.endpoint);
  if (!approval || approval.serverId !== serverId) return new PulseNetworkError();
  if (
    localNetwork(connection.endpoint) !== approval.network ||
    (error instanceof Error && error.message === "Connection reached a different host")
  ) {
    discardLan(approval);
    return new PulseNetworkError();
  }
  return null;
}

// DaemonClient also opens sockets on its own reconnect timer. Recheck the original
// approval there, including for a probe client adopted by the host controller.
export function guardDaemonSocket(
  factory: WebSocketFactory,
  connection: HostConnection,
  serverId?: string | null,
  first?: LanApproval,
): WebSocketFactory {
  if (!isPulseAndroid || connection.type === "routed") return factory;
  const approval = checkPulseConnection(connection, serverId, first);
  if (!pulseNetwork()?.prepare()) throw new PulseNetworkError();
  const guarded: WebSocketFactory = (url, options) => {
    if (!approval) {
      if (!url.startsWith("wss://")) throw new PulseNetworkError();
      return factory(url, options);
    }
    const current = checkPulseConnection(
      connection,
      approval.serverId,
      approval.serverId ? undefined : first,
    );
    if (
      current !== approval ||
      url !== buildDaemonWebSocketUrl(approval.endpoint, { useTls: false })
    )
      throw new PulseNetworkError();
    return factory(url, {
      ...options,
      headers: {
        ...options?.headers,
        "X-Pulse-Network": approval.network + " " + approval.endpoint,
      },
    });
  };
  guarded.supportsDrain = factory.supportsDrain;
  return guarded;
}
