/**
 * Borra los factores de verificación en dos pasos de un usuario (p.ej. perdió el celular).
 * Al volver a entrar, si es admin, el dashboard le pide configurar la app de nuevo.
 *
 *   npm run user:mfa-reset -- persona@negocio.com
 *
 * Usa la secret key: correrlo solo desde una máquina de confianza. Queda registrado en audit_log.
 */
import { adminClient, parseArgs } from "./_env";

async function main() {
  const { positional } = parseArgs();
  const email = positional[0]?.trim().toLowerCase();
  if (!email) {
    console.error("Uso: npm run user:mfa-reset -- <email>");
    process.exit(1);
  }
  const supabase = adminClient();

  let userId: string | undefined;
  for (let page = 1; !userId; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    userId = data.users.find((u) => u.email?.toLowerCase() === email)?.id;
    if (data.users.length < 1000) break;
  }
  if (!userId) throw new Error(`No existe un usuario con email ${email}.`);

  const { data: list, error: listErr } = await supabase.auth.admin.mfa.listFactors({ userId });
  if (listErr) throw listErr;
  if (!list.factors.length) {
    console.log(`${email} no tiene factores de verificación en dos pasos.`);
    return;
  }
  for (const f of list.factors) {
    const { error } = await supabase.auth.admin.mfa.deleteFactor({ id: f.id, userId });
    if (error) throw error;
    console.log(`✓ Borrado: ${f.friendly_name ?? f.id} (${f.factor_type}, ${f.status})`);
  }

  const { data: members } = await supabase.from("workspace_members").select("workspace_id").eq("user_id", userId);
  for (const m of members ?? []) {
    await supabase.from("audit_log").insert({ workspace_id: m.workspace_id, actor_id: null, action: "mfa.reset_by_script", entity: "user", entity_id: userId, data: { email, factores: list.factors.length } });
  }
  console.log(`Listo. ${email} va a tener que configurar la app de códigos de nuevo la próxima vez que entre.`);
}

main().catch((e) => {
  console.error("✗", e instanceof Error ? e.message : e);
  process.exit(1);
});
