import { Suspense } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatDateTime } from "@/lib/format";
import { ActionForm, Field, inputCls } from "@/components/action-form";
import { Card } from "@/components/ui";
import { NotAdmin, requireAdminView } from "../admin-only";
import { changeRole, inviteMember } from "./actions";

export default function EquipoPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Cargando…</p>}>
      <Content />
    </Suspense>
  );
}

const ROLE_HELP = "Admin: todo · Vendedor: inbox, mesa de cotización, aprobar, ver costos · Viewer: solo lectura sin costos.";

async function Content() {
  const { m, isAdmin } = await requireAdminView();
  if (!isAdmin) return <NotAdmin />;
  const admin = createAdminClient();
  const { data: members } = await admin.from("workspace_members").select("user_id, role, created_at").eq("workspace_id", m.workspaceId).order("created_at");
  const { data: users } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const byId = new Map((users?.users ?? []).map((u) => [u.id, u]));

  return (
    <div className="flex flex-col gap-4">
      <Card title="Equipo">
        <p className="mb-2 text-xs text-zinc-500">{ROLE_HELP} Los mismos permisos aplican en la mesa de cotización de Claude Code.</p>
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-zinc-500"><tr><th className="py-1">Usuario</th><th>Rol</th><th>Último acceso</th><th /></tr></thead>
          <tbody>
            {(members ?? []).map((mem) => {
              const u = byId.get(mem.user_id);
              return (
                <tr key={mem.user_id} className="border-t border-zinc-100 dark:border-zinc-800">
                  <td className="py-2">{u?.email ?? mem.user_id}{mem.user_id === m.id && " (vos)"}{u && !u.last_sign_in_at && <span className="ml-1 text-xs text-amber-600">invitación pendiente</span>}</td>
                  <td>
                    <ActionForm action={changeRole} hideSubmit className="flex items-center gap-1">
                      <input type="hidden" name="userId" value={mem.user_id} />
                      <select name="role" defaultValue={mem.role} className="rounded border border-zinc-300 bg-transparent px-1 py-0.5 text-xs dark:border-zinc-700">
                        <option value="admin">Admin</option><option value="vendedor">Vendedor</option><option value="viewer">Viewer</option>
                      </select>
                      <button className="text-xs text-green-700">Guardar</button>
                      {mem.user_id !== m.id && <button name="remove" value="1" className="text-xs text-red-600">Quitar</button>}
                    </ActionForm>
                  </td>
                  <td className="text-xs text-zinc-500">{formatDateTime(u?.last_sign_in_at)}</td>
                  <td />
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <Card title="Invitar">
        <ActionForm action={inviteMember} submitLabel="Invitar" className="flex flex-wrap items-end gap-3">
          <Field label="Email"><input name="email" type="email" required className={inputCls} /></Field>
          <Field label="Rol">
            <select name="role" defaultValue="vendedor" className={inputCls}><option value="vendedor">Vendedor</option><option value="admin">Admin</option><option value="viewer">Viewer</option></select>
          </Field>
        </ActionForm>
      </Card>
    </div>
  );
}
