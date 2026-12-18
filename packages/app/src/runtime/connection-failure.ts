export type ConnectionFailureCategory =
  | "timeout"
  | "refused"
  | "tls"
  | "unauthorized"
  | "protocol"
  | "network_changed"
  | "cancelled"
  | "unknown";

function errorText(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const fields = error as { name?: unknown; message?: unknown; code?: unknown };
  return [fields.name, fields.message, fields.code]
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .toLowerCase();
}

export function classifyConnectionFailure(error: unknown): ConnectionFailureCategory {
  const text = errorText(error);
  if (/timeout|timed out|etimedout/.test(text)) return "timeout";
  if (/econnrefused|connection refused/.test(text)) return "refused";
  if (/tls|ssl|certificate/.test(text)) return "tls";
  if (/unauthori[sz]ed|incorrect password|password required/.test(text)) return "unauthorized";
  if (/protocol|handshake|websocket/.test(text)) return "protocol";
  if (/network changed|network_changed|network is unavailable/.test(text)) return "network_changed";
  if (/cancelled|canceled|aborterror/.test(text)) return "cancelled";
  return "unknown";
}
