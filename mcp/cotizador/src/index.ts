// Punto de entrada del MCP cotizador (stdio). Lo levanta Claude Code vía .mcp.json.
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { log } from "./log.ts";
import { createCotizadorServer } from "./server.ts";
import { createUserClient, resolveMembership } from "./supabase.ts";

async function main() {
  const client = createUserClient();
  // No bloquea el arranque si no hay sesión: cada tool devuelve el error con la instrucción de login.
  resolveMembership(client)
    .then((m) => log.info(`sesión: ${m.email} (${m.role}) en "${m.workspaceName}"`))
    .catch((e) => log.warn(e instanceof Error ? e.message : String(e)));

  const server = createCotizadorServer(client);
  await server.connect(new StdioServerTransport());
  log.info("listo (stdio)");
}

main().catch((e) => {
  log.error(e instanceof Error ? e.stack ?? e.message : String(e));
  process.exit(1);
});
