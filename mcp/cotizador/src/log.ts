// stdout es el canal JSON-RPC del MCP: todo log va a stderr.
const write = (level: string, args: unknown[]) =>
  process.stderr.write(`[cotizador] ${level} ${args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")}\n`);

export const log = {
  info: (...a: unknown[]) => write("info", a),
  warn: (...a: unknown[]) => write("warn", a),
  error: (...a: unknown[]) => write("error", a),
};
