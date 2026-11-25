/**
 * Carga en Supabase Vault la URL y el secreto que usa pg_cron para disparar
 * /api/jobs/tick (kick_tick). Lee JOBS_TICK_SECRET de .env.local y NUNCA lo imprime.
 *
 *   npm run vault:setup -- https://tu-app.vercel.app
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs, requireVar } from "./_env";

const { positional } = parseArgs();
const base = (positional[0] ?? process.env.APP_BASE_URL ?? "").replace(/\/$/, "");
if (!/^https:\/\//.test(base)) {
  console.error("Uso: npm run vault:setup -- https://tu-app.vercel.app   (tiene que ser https público)");
  process.exit(1);
}
const secret = requireVar("JOBS_TICK_SECRET");
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const sql = `
do $$
declare v_id uuid;
begin
  select id into v_id from vault.secrets where name = 'jobs_tick_url';
  if v_id is null then perform vault.create_secret(${q(`${base}/api/jobs/tick`)}, 'jobs_tick_url');
  else perform vault.update_secret(v_id, ${q(`${base}/api/jobs/tick`)}); end if;
  select id into v_id from vault.secrets where name = 'jobs_tick_secret';
  if v_id is null then perform vault.create_secret(${q(secret)}, 'jobs_tick_secret');
  else perform vault.update_secret(v_id, ${q(secret)}); end if;
end $$;
select name, updated_at from vault.secrets where name in ('jobs_tick_url', 'jobs_tick_secret');`;

const dir = mkdtempSync(join(tmpdir(), "vault-"));
const file = join(dir, "vault.sql");
try {
  writeFileSync(file, sql, { mode: 0o600 });
  const out = execFileSync("npx", ["supabase", "db", "query", "--remote", "--yes", "-f", file], { encoding: "utf8" });
  console.log(out.replace(secret, "<oculto>"));
  console.log(`✓ Vault listo: pg_cron va a llamar a ${base}/api/jobs/tick`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
