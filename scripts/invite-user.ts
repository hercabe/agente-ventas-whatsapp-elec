/**
 * Invita (o crea) un usuario y lo agrega al workspace con un rol.
 *
 *   npm run user:invite -- persona@negocio.com vendedor
 *   npm run user:invite -- admin@negocio.com admin --password 'Cable2x2.5mm'   # crea sin email (útil la 1ª vez / local)
 *   Opcional: --workspace principal   (slug; por defecto el único workspace existente)
 *
 * La invitación usa el template "Invite user" de Supabase, que debe apuntar a:
 *   {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=invite&next=/auth/set-password
 */
import { adminClient, parseArgs } from "./_env";
import { checkNewPassword } from "../src/lib/password-policy";

const ROLES = ["admin", "vendedor", "viewer"] as const;
type Role = (typeof ROLES)[number];

async function main() {
  const { positional, flags } = parseArgs();
  const [email, roleArg] = positional;
  const role = (roleArg ?? "vendedor") as Role;
  if (!email || !ROLES.includes(role)) {
    console.error("Uso: npm run user:invite -- <email> <admin|vendedor|viewer> [--password X] [--workspace slug]");
    process.exit(1);
  }

  const supabase = adminClient();

  // Workspace: por slug o el único existente (v1 opera un solo negocio).
  const wsQuery = supabase.from("workspaces").select("id, name, slug");
  const { data: workspaces, error: wsErr } =
    typeof flags.workspace === "string" ? await wsQuery.eq("slug", flags.workspace) : await wsQuery;
  if (wsErr) throw wsErr;
  if (!workspaces?.length) throw new Error("No hay workspaces. Corré las migraciones y el seed primero.");
  if (workspaces.length > 1 && typeof flags.workspace !== "string") {
    throw new Error(`Hay varios workspaces; indicá --workspace (${workspaces.map((w) => w.slug).join(", ")})`);
  }
  const ws = workspaces[0];

  let userId: string;
  if (typeof flags.password === "string") {
    const problem = await checkNewPassword(flags.password, email);
    if (problem) throw new Error(`Contraseña rechazada: ${problem}`);
    const { data, error } = await supabase.auth.admin.createUser({
      email,
      password: flags.password,
      email_confirm: true,
    });
    if (error) throw error;
    userId = data.user.id;
    console.log(`Usuario creado: ${email}`);
  } else {
    const { data, error } = await supabase.auth.admin.inviteUserByEmail(email);
    if (error) throw error;
    userId = data.user.id;
    console.log(`Invitación enviada a ${email}`);
  }

  const { error: memberErr } = await supabase
    .from("workspace_members")
    .upsert({ workspace_id: ws.id, user_id: userId, role }, { onConflict: "workspace_id,user_id" });
  if (memberErr) throw memberErr;

  await supabase.from("audit_log").insert({
    workspace_id: ws.id,
    action: "member.invited",
    entity: "user",
    entity_id: userId,
    data: { email, role, via: "script" },
  });

  console.log(`→ ${email} es ${role} en "${ws.name}"`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
