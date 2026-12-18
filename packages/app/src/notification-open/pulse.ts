import type { AgentSnapshotPayload } from "@getpaseo/protocol/messages";
import type { HostRuntimeStore, HostRuntimeSnapshot } from "@/runtime/host-runtime";
import { pulseHostBinding, takePulseTarget } from "@/push-notifications/pulse-targets";
import type { NotificationOpenTarget } from "./model";
import { parseNotificationOpenTarget } from "./model";

type Agent = Pick<
  AgentSnapshotPayload,
  "id" | "workspaceId" | "archivedAt" | "internal" | "background"
>;
interface LookupClient {
  isConnected: boolean;
  getLastServerInfoMessage(): { serverId: string } | null;
  fetchAgent(input: { agentId: string; timeout: number }): Promise<{ agent: Agent } | null>;
  listTerminals(
    cwd: undefined,
    requestId: undefined,
    options: { workspaceId: string },
  ): Promise<{ terminals: { id: string; workspaceId?: string }[] }>;
}
interface Runtime {
  getSnapshot(serverId: string):
    | (Pick<HostRuntimeSnapshot, "connectionStatus" | "connectionEpoch"> & {
        client: LookupClient | null;
      })
    | null;
  getHosts(): (Parameters<typeof pulseHostBinding>[0] & { serverId: string })[];
  subscribe: HostRuntimeStore["subscribe"];
}

function workspaceFor(agent: Agent | undefined, agentId: string) {
  if (agent?.id !== agentId || agent.archivedAt || agent.internal || agent.background) return null;
  return agent.workspaceId && /^[A-Za-z0-9_-]{1,128}$/.test(agent.workspaceId)
    ? agent.workspaceId
    : null;
}

function connecting(runtime: Runtime, serverId: string) {
  const status = runtime.getSnapshot(serverId)?.connectionStatus;
  return status === "connecting" || status === "idle";
}

function waitForConnection(runtime: Runtime, serverId: string): Promise<void> {
  let finish = () => {};
  const ready = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const timer = setTimeout(finish, 8000);
  const unsubscribe = runtime.subscribe(serverId, () => {
    if (!connecting(runtime, serverId)) finish();
  });
  return ready.finally(() => {
    clearTimeout(timer);
    unsubscribe();
  });
}

export async function resolvePulseTap(
  identifier: string,
  runtime: Runtime,
): Promise<NotificationOpenTarget | null> {
  const entry = await takePulseTarget(identifier, false, true);
  if (!entry) return null;
  const { target, binding } = entry;
  const { serverId } = target;
  const host = runtime.getHosts().find((item) => item.serverId === serverId);
  const invalid = async () => {
    await takePulseTarget(identifier);
    return null;
  };
  if (!host || (await pulseHostBinding(host)) !== binding) return invalid();
  const registered = () => runtime.getHosts().includes(host);
  if (connecting(runtime, serverId)) {
    await waitForConnection(runtime, serverId);
  }
  const snapshot = runtime.getSnapshot(serverId);
  const client = snapshot?.client;
  if (!client) return null;
  function current() {
    const live = runtime.getSnapshot(serverId);
    return (
      registered() &&
      live?.connectionStatus === "online" &&
      live.client === client &&
      live.connectionEpoch === snapshot?.connectionEpoch &&
      client?.isConnected &&
      client.getLastServerInfoMessage()?.serverId === serverId
    );
  }
  if (!current()) return null;
  if (target.kind === "plugin") {
    const parsed = parseNotificationOpenTarget({
      kind: "plugin",
      serverId,
      pluginId: target.pluginId,
      notificationId: target.notificationId,
      ...(target.open ? { open: target.open } : {}),
      ...(target.data ? { data: target.data } : {}),
    });
    return parsed?.kind === "plugin" ? parsed : invalid();
  }
  if (target.kind === "agent") {
    const result = await client.fetchAgent({ agentId: target.agentId, timeout: 5000 });
    const workspaceId = workspaceFor(result?.agent, target.agentId);
    if (!current()) return null;
    return workspaceId ? { ...target, workspaceId } : invalid();
  }
  const result = await client.listTerminals(undefined, undefined, {
    workspaceId: target.workspaceId,
  });
  const matches = result.terminals.filter((item) => item.id === target.terminalId);
  if (!current()) return null;
  return matches.length === 1 && matches[0].workspaceId === target.workspaceId ? target : invalid();
}
