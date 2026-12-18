import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DaemonClientConfig } from "@getpaseo/client/internal/daemon-client";
import {
  DaemonAuthenticationError,
  DaemonHelloRejectedError,
} from "@getpaseo/client/internal/daemon-client";
import type { DaemonConnectionDependencies, DaemonProbeClient } from "./test-daemon-connection";
import { createHostLogger } from "@/runtime/host-logger";

const pulse = vi.hoisted(() => ({ isPulseAndroid: false }));
vi.mock("@/constants/build-profile", () => pulse);
const network = vi.hoisted(() => ({ prepare: () => true, networkFor: vi.fn(() => "wifi-1") }));
vi.mock("@/runtime/pulse-network-native", () => ({ pulseNetwork: () => network }));

class FakeDaemonClient implements DaemonProbeClient {
  readonly lastError: string | null;
  private connected = false;

  constructor(
    private readonly probe: FakeDaemonProbe,
    readonly config: DaemonClientConfig,
  ) {
    this.lastError = probe.nextLastError;
  }

  async connect(): Promise<void> {
    if (this.probe.nextConnectError) {
      throw this.probe.nextConnectError;
    }
    this.connected = true;
  }

  getLastServerInfoMessage() {
    if (!this.connected) return null;
    return {
      serverId: "srv_probe_test",
      hostname: "probe-host",
    };
  }

  async close(): Promise<void> {
    this.connected = false;
    this.probe.closedClients.push(this);
  }
}

class FakeDaemonProbe {
  diagnosticLines: string[] = [];
  createdClients: FakeDaemonClient[] = [];
  closedClients: FakeDaemonClient[] = [];
  clientIdsRequested = 0;
  nextConnectError: Error | null = null;
  nextLastError: string | null = null;

  readonly deps: DaemonConnectionDependencies<FakeDaemonClient> = {
    createLogger: (readServerId) => {
      const capture = (...values: unknown[]) => {
        this.diagnosticLines.push(values.map(String).join(" "));
      };
      return createHostLogger(readServerId, { log: capture, warn: capture, error: capture });
    },
    getClientId: async () => {
      this.clientIdsRequested += 1;
      return "cid_shared_probe_test";
    },
    resolveAppVersion: () => null,
    createDesktopTransportFactory: () => null,
    buildDesktopTransportUrl: (target) => {
      if (target.transportType === "ssh") {
        return `paseo+desktop://ssh?host=${encodeURIComponent(target.host)}`;
      }
      return `paseo+desktop://${target.transportType}?path=${encodeURIComponent(target.transportPath)}`;
    },
    createClient: (config) => {
      const client = new FakeDaemonClient(this, config);
      this.createdClients.push(client);
      return client;
    },
  };

  failNextConnection(error: Error, lastError: string | null): void {
    this.nextConnectError = error;
    this.nextLastError = lastError;
  }

  createdConfigs(): DaemonClientConfig[] {
    return this.createdClients.map((client) => client.config);
  }
}

describe("test-daemon-connection connectToDaemon", () => {
  let probe: FakeDaemonProbe;

  beforeEach(() => {
    pulse.isPulseAndroid = false;
    vi.stubGlobal("__DEV__", false);
    probe = new FakeDaemonProbe();
  });

  it("blocks an unconfirmed Pulse LAN probe before creating a client", async () => {
    pulse.isPulseAndroid = true;
    const { connectToDaemon } = await import("./test-daemon-connection");
    await expect(
      connectToDaemon(
        { id: "direct:test", type: "directTcp", endpoint: "192.168.1.9:6767" },
        undefined,
        probe.deps,
      ),
    ).rejects.toThrow(/TLS/);
    expect(probe.createdClients).toHaveLength(0);
  });

  it.each([undefined, "srv_probe_test"])(
    "keeps upstream probes outside Pulse for %s",
    async (serverId) => {
      const { connectToDaemon } = await import("./test-daemon-connection");
      await connectToDaemon(
        { id: "lan", type: "directTcp", endpoint: "office.local:6767" },
        { serverId },
        probe.deps,
      );
      expect(probe.createdClients).toHaveLength(1);
    },
  );

  it.each([
    "outside.invalid:6767",
    "office.local:6767",
    "192.168.1.9@outside.invalid:6767",
    "172.32.1.4:6767",
    "010.0.0.1:12",
    "192.168.1.9:65536",
    "[2001:db8::7]:44",
  ])("refuses ambiguous or non-local %s before asking", async (endpoint) => {
    pulse.isPulseAndroid = true;
    const { confirmLan } = await import("@/runtime/pulse-network");
    const ask = vi.fn(async () => true);
    await expect(confirmLan(endpoint, ask)).rejects.toThrow(/TLS/);
    expect(ask).not.toHaveBeenCalled();
  });

  it.each(["192.168.1.9:6767", "[fd12::1]:6767", "10.0.0.1:80"])(
    "binds only a successful probe to its exact target and network %s",
    async (endpoint) => {
      pulse.isPulseAndroid = true;
      const { connectToDaemon } = await import("./test-daemon-connection");
      const { bindLan, checkPulseConnection, confirmLan, guardDaemonSocket } =
        await import("@/runtime/pulse-network");
      const connection = { id: "lan", type: "directTcp" as const, endpoint };
      expect(await confirmLan(endpoint, async () => false)).toBeNull();
      expect(() => checkPulseConnection(connection, "srv_probe_test")).toThrow(/TLS/);
      const lanApproval = (await confirmLan(endpoint, async () => true))!;
      const socket = vi.fn(() => {
        throw new Error("mock transport");
      });
      const dial = guardDaemonSocket(socket, connection, null, lanApproval);
      const result = await connectToDaemon(
        connection,
        { lanApproval, expectedServerId: null },
        probe.deps,
      );
      expect(() => checkPulseConnection(connection, result.serverId)).toThrow(/TLS/);
      bindLan(lanApproval, result.serverId);
      expect(() => dial(result.client.config.url)).toThrow("mock transport");
      expect(() => dial("ws://outside.invalid/ws")).toThrow(/TLS/);
      await connectToDaemon(connection, { expectedServerId: result.serverId }, probe.deps);
      expect(() => checkPulseConnection(connection, "other")).toThrow(/TLS/);
      expect(() =>
        checkPulseConnection({ ...connection, endpoint: "192.168.1.9:5000" }, result.serverId),
      ).toThrow(/TLS/);
      network.networkFor.mockReturnValueOnce("wifi-2");
      expect(() => dial(result.client.config.url)).toThrow(/TLS/);
      expect(() => dial(result.client.config.url)).toThrow(/TLS/);
      expect(socket).toHaveBeenCalledTimes(1);
    },
  );

  it("never retries a TLS failure over plaintext", async () => {
    pulse.isPulseAndroid = true;
    const { connectToDaemon } = await import("./test-daemon-connection");
    probe.nextConnectError = new Error("TLS handshake failed");
    await expect(
      connectToDaemon(
        { id: "tls", type: "directTcp", endpoint: "office.invalid:443", useTls: true },
        undefined,
        probe.deps,
      ),
    ).rejects.toThrow(/TLS/);
    expect(probe.createdConfigs().map((config) => config.url)).toEqual(["wss://office.invalid/ws"]);
  });

  it("rejects a network change while the confirmation is open", async () => {
    pulse.isPulseAndroid = true;
    const { confirmLan } = await import("@/runtime/pulse-network");
    await expect(
      confirmLan("192.168.1.9:6767", async () => {
        network.networkFor.mockReturnValueOnce("wifi-2");
        return true;
      }),
    ).rejects.toThrow(/TLS/);
  });

  it("keeps protected relay pairing and rejects a plaintext relay or WSS downgrade", async () => {
    pulse.isPulseAndroid = true;
    const { connectToDaemon } = await import("./test-daemon-connection");
    const relay = {
      id: "relay",
      type: "relay" as const,
      relayEndpoint: "relay.invalid:443",
      daemonPublicKeyB64: "fake",
      minimumSecurityMode: "protected" as const,
    };
    await expect(
      connectToDaemon({ ...relay, useTls: false }, { serverId: "srv_probe_test" }, probe.deps),
    ).rejects.toThrow(/TLS/);
    const { client } = await connectToDaemon(relay, { serverId: "srv_probe_test" }, probe.deps);
    expect(client.config.e2ee).toMatchObject({ enabled: true, minimumMode: "protected" });
    expect(client.config.url).toMatch(/^wss:/);
    expect(() => client.config.webSocketFactory!("ws://relay.invalid/ws")).toThrow(/TLS/);
    expect(probe.createdClients).toHaveLength(1);
  });

  it.each([undefined, "srv_probe_test"])(
    "logs learned host identity on an adopted probe initially given %s",
    async (serverId) => {
      const { connectToDaemon } = await import("./test-daemon-connection");
      const result = await connectToDaemon(
        { id: "direct:test", type: "directTcp", endpoint: "localhost:6767" },
        { serverId, expectedServerId: serverId ?? null },
        probe.deps,
      );
      try {
        expect(result.client.config.expectedServerId).toBe(serverId ?? null);
        result.client.config.logger!.error({ err: new Error("socket closed") }, "connection_error");
        const record = JSON.parse(probe.diagnosticLines[0]!.slice("connection_error ".length));
        expect(record.serverId).toBe("srv_probe_test");
        expect(record.err.message).toBe("socket closed");
        await result.client.close();
        expect(result.client.getLastServerInfoMessage()).toBeNull();
        result.client.config.logger!.error({ err: new Error("disconnected") }, "connection_error");
        const closedRecord = JSON.parse(
          probe.diagnosticLines[1]!.slice("connection_error ".length),
        );
        expect(closedRecord.serverId).toBe("srv_probe_test");
        expect(closedRecord.err.message).toBe("disconnected");
      } finally {
        await result.client.close();
      }
    },
  );

  it.each([
    { id: "direct:lan:6767", type: "directTcp" as const, endpoint: "lan:6767" },
    {
      id: "relay:test",
      type: "relay" as const,
      relayEndpoint: "relay.paseo.sh:443",
      daemonPublicKeyB64: "pubkey",
    },
  ])("adoptable $type probe clients use the app WebSocket factory", async (connection) => {
    const { connectToDaemon } = await import("./test-daemon-connection");
    const { createAppWebSocketFactory } = await import("@/runtime/websocket-factory");
    const result = await connectToDaemon(connection, { serverId: "srv_probe_test" }, probe.deps);
    try {
      expect(result.client.config.webSocketFactory).toBe(createAppWebSocketFactory());
    } finally {
      await result.client.close();
    }
  });

  it("reuses the app clientId for direct connections", async () => {
    const { connectToDaemon } = await import("./test-daemon-connection");
    const first = await connectToDaemon(
      {
        id: "direct:lan:6767",
        type: "directTcp",
        endpoint: "lan:6767",
      },
      undefined,
      probe.deps,
    );
    await first.client.close();

    const second = await connectToDaemon(
      {
        id: "direct:lan:6767",
        type: "directTcp",
        endpoint: "lan:6767",
      },
      undefined,
      probe.deps,
    );
    await second.client.close();

    const [firstConfig, secondConfig] = probe.createdConfigs();
    expect(firstConfig?.clientId).toBe("cid_shared_probe_test");
    expect(secondConfig?.clientId).toBe("cid_shared_probe_test");
    expect(probe.clientIdsRequested).toBe(2);
  });

  it("keeps direct TCP probes on the renderer WebSocket", async () => {
    const { connectToDaemon } = await import("./test-daemon-connection");
    const deps = {
      ...probe.deps,
      createWebSocketTransportFactory: () => {
        throw new Error("Direct TCP must not use the desktop WebSocket bridge");
      },
    };

    const result = await connectToDaemon(
      {
        id: "direct:lan:6767",
        type: "directTcp",
        endpoint: "lan:6767",
      },
      undefined,
      deps,
    );
    await result.client.close();

    expect(probe.createdConfigs()[0]?.transportFactory).toBeUndefined();
  });

  it("keeps the bundle cache factory on a probe client that the host runtime can adopt", async () => {
    const { connectToDaemon } = await import("./test-daemon-connection");
    const createPluginClientBundleStore = () => ({
      async load() {
        return [];
      },
      async replace() {},
    });
    const { client } = await connectToDaemon(
      { id: "direct:lan:6767", type: "directTcp", endpoint: "lan:6767" },
      { createPluginClientBundleStore },
      probe.deps,
    );
    expect(client.config.createPluginClientBundleStore).toBe(createPluginClientBundleStore);
    await client.close();
  });

  it("encodes the local socket target into the client config", async () => {
    const { connectToDaemon } = await import("./test-daemon-connection");
    const result = await connectToDaemon(
      {
        id: "socket:/tmp/paseo.sock",
        type: "directSocket",
        path: "/tmp/paseo.sock",
      },
      undefined,
      probe.deps,
    );
    await result.client.close();

    expect(probe.createdConfigs()[0]?.url).toBe("paseo+desktop://socket?path=%2Ftmp%2Fpaseo.sock");
  });

  it("uses the desktop transport for Remote SSH connections", async () => {
    const { connectToDaemon } = await import("./test-daemon-connection");
    const transportFactory = vi.fn();
    const result = await connectToDaemon(
      {
        id: "ssh:deploy%40example.com:2222:%2Fkeys%2Fpaseo",
        type: "remoteSsh",
        host: "deploy@example.com",
        sshPort: 2222,
        daemonPort: 7777,
      },
      undefined,
      {
        ...probe.deps,
        createDesktopTransportFactory: () => transportFactory,
      },
    );
    await result.client.close();

    expect(probe.createdConfigs()[0]).toMatchObject({
      url: "paseo+desktop://ssh?host=deploy%40example.com",
      transportFactory,
    });
  });

  it("passes the host password into the client config", async () => {
    const { connectToDaemon } = await import("./test-daemon-connection");
    const result = await connectToDaemon(
      {
        id: "direct:lan:6767",
        type: "directTcp",
        endpoint: "lan:6767",
      },
      { password: "shared-secret" },
      probe.deps,
    );
    await result.client.close();

    expect(probe.createdConfigs()[0]?.password).toBe("shared-secret");
  });

  it("passes performance tracing into the connected client", async () => {
    const { connectToDaemon } = await import("./test-daemon-connection");
    const trace = {
      isEnabled: () => true,
      beginSection: vi.fn(),
      endSection: vi.fn(),
    };
    const result = await connectToDaemon(
      {
        id: "direct:lan:6767",
        type: "directTcp",
        endpoint: "lan:6767",
      },
      { trace },
      probe.deps,
    );
    await result.client.close();

    expect(probe.createdConfigs()[0]?.trace).toBe(trace);
  });

  it("uses relay TLS from the stored connection", async () => {
    const { connectToDaemon } = await import("./test-daemon-connection");
    const tlsResult = await connectToDaemon(
      {
        id: "relay:wss:[::1]:443",
        type: "relay",
        relayEndpoint: "[::1]:443",
        useTls: true,
        daemonPublicKeyB64: "pubkey",
      },
      { serverId: "srv_probe_test" },
      probe.deps,
    );
    await tlsResult.client.close();

    const plainResult = await connectToDaemon(
      {
        id: "relay:relay.paseo.sh:443",
        type: "relay",
        relayEndpoint: "relay.paseo.sh:443",
        useTls: false,
        daemonPublicKeyB64: "pubkey",
      },
      { serverId: "srv_probe_test" },
      probe.deps,
    );
    await plainResult.client.close();

    expect(probe.createdConfigs()[0]?.url).toMatch(/^wss:\/\/\[::1\]\/ws\?/);
    expect(probe.createdConfigs()[1]?.url).toMatch(/^ws:\/\/relay\.paseo\.sh:443\/ws\?/);
  });

  it("surfaces auth rejection as an incorrect password", async () => {
    const { connectToDaemon } = await import("./test-daemon-connection");
    probe.failNextConnection(
      new DaemonAuthenticationError("incorrect_password"),
      "Transport closed (code 4001)",
    );

    await expect(
      connectToDaemon(
        {
          id: "direct:lan:6767",
          type: "directTcp",
          endpoint: "lan:6767",
        },
        { password: "wrong-secret" },
        probe.deps,
      ),
    ).rejects.toMatchObject({
      message: "Incorrect password",
      authFailureReason: "incorrect_password",
      helloRejection: { reason: "incorrect_password", accepts: ["password"] },
    });
  });

  it("propagates non-password hello.rejected refusals via getConnectionHelloRejection", async () => {
    const { connectToDaemon, getConnectionAuthFailureReason, getConnectionHelloRejection } =
      await import("./test-daemon-connection");
    probe.failNextConnection(
      new DaemonHelloRejectedError({
        reason: "pairing_required",
        accepts: ["invite"],
        message: "Pair again",
      }),
      "Connection refused (pairing_required)",
    );

    const error = await connectToDaemon(
      {
        id: "direct:lan:6767",
        type: "directTcp",
        endpoint: "lan:6767",
      },
      {},
      probe.deps,
    ).catch((caught: unknown) => caught);

    expect(getConnectionAuthFailureReason(error)).toBeNull();
    expect(getConnectionHelloRejection(error)).toEqual({
      reason: "pairing_required",
      accepts: ["invite"],
      message: "Pair again",
    });
  });

  it("keeps generic transport failures generic when a password was supplied", async () => {
    const { connectToDaemon } = await import("./test-daemon-connection");
    probe.failNextConnection(new Error("Transport error"), "Transport error");

    await expect(
      connectToDaemon(
        {
          id: "direct:lan:6767",
          type: "directTcp",
          endpoint: "lan:6767",
        },
        { password: "shared-secret" },
        probe.deps,
      ),
    ).rejects.toMatchObject({
      message: "Transport error",
    });
  });

  it("uses resolved app client identity instead of hardcoding mobile on probe-adopted connections", async () => {
    const { buildClientConfig } = await import("./test-daemon-connection");
    const { resolveDesktopClientIdentity } = await import("@/devices/client-info-parsers");
    const config = await buildClientConfig(
      {
        id: "relay:test",
        type: "relay",
        relayEndpoint: "relay.paseo.sh:443",
        daemonPublicKeyB64: "pubkey",
      },
      "srv_probe_test",
      {},
      {
        ...probe.deps,
        resolveClientIdentity: () =>
          resolveDesktopClientIdentity({
            platform: "darwin",
            deviceName: "Mo-MacBook-Pro",
            osVersion: "15.3.1",
            browserHostLabel: "Mo-MacBook-Pro · Window 1 (A1B2C3)",
          }),
      },
    );
    expect(config.clientType).toBe("browser");
    expect(config.clientInfo).toMatchObject({
      appKind: "desktop",
      platform: "macos",
      name: "Mo-MacBook-Pro",
      osName: "macOS",
      osVersion: "15.3.1",
    });
  });
});
