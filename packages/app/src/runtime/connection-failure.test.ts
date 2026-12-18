import { describe, expect, it } from "vitest";
import { classifyConnectionFailure } from "./connection-failure";

describe("classifyConnectionFailure", () => {
  it.each([
    [{ code: "ETIMEDOUT", message: "timeout at 192.168.1.24:6767" }, "timeout"],
    [{ message: "connect ECONNREFUSED 10.0.0.4:6767" }, "refused"],
    [{ name: "TLSHandshakeError", message: "certificate at private.example" }, "tls"],
    [{ message: "unauthorized for host 192.168.1.8" }, "unauthorized"],
    [{ message: "WebSocket protocol mismatch" }, "protocol"],
    [{ message: "network changed on Wi-Fi" }, "network_changed"],
    [{ name: "AbortError", message: "cancelled at private endpoint" }, "cancelled"],
    [{ message: "private endpoint 192.168.1.2:6767" }, "unknown"],
    ["secret endpoint 192.168.1.2", "unknown"],
  ] as const)("classifies an error without returning its text", (error, category) => {
    const result = classifyConnectionFailure(error);
    expect(result).toBe(category);
    expect(result).not.toContain("192.168");
    expect(result).not.toContain("private");
  });
});
