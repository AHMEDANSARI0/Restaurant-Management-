type LogLevel = "info" | "warn" | "error";

interface LogEntry {
  ts: string;
  level: LogLevel;
  msg: string;
  correlationId?: string;
  tenantId?: string;
  [key: string]: unknown;
}

export function log(
  level: LogLevel,
  msg: string,
  context: Record<string, unknown> = {},
): void {
  const entry: LogEntry = {
    ts: new Date().toISOString(),
    level,
    msg,
    ...context,
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export function info(msg: string, context?: Record<string, unknown>) {
  log("info", msg, context);
}

export function warn(msg: string, context?: Record<string, unknown>) {
  log("warn", msg, context);
}

export function error(msg: string, context?: Record<string, unknown>) {
  log("error", msg, context);
}
