"use server";

import { refresh } from "next/cache";
import { audit } from "@/lib/audit";
import { ForbiddenError, requireRole } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

export type TeamState = { ok: boolean; message: string } | undefined;
const fail = (e: unknown): TeamState => ({ ok: false, message: e instanceof ForbiddenError || e instanceof Error ? e.message : "Error inesperado" });
const ROLES = ["admin", "vendedor", "viewer"];

export async function inviteMember(_: TeamState, fd: FormData): Promise<TeamState> {
  try {
    const m = await requireRole(["admin"]);
    const email = String(fd.get("email") ?? "").trim().toLowerCase();
    const role = String(fd.get("role"));
    if (!/^\S+@\S+\.\S+$/.test(email) || !ROLES.includes(role)) return { ok: false, message: "Email o rol inválido." };
    const admin = createAdminClient();
    const base = process.env.APP_BASE_URL?.replace(/\/$/, "");
    const { data, error } = await admin.auth.admin.inviteUserByEmail(email, base ? { redirectTo: `${base}/auth/set-password` } : undefined);
    let userId = data?.user?.id;
    if (error) {
      // Ya existe: buscarlo y solo agregar la membresía.
      const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
      userId = list?.users.find((u) => u.email?.toLowerCase() === email)?.id;
      if (!userId) throw new Error(error.message);
    }
    const { error: mErr } = await admin.from("workspace_members").upsert({ workspace_id: m.workspaceId, user_id: userId, role }, { onConflict: "workspace_id,user_id" });
    if (mErr) throw new Error(mErr.message);
    await audit(admin, { workspaceId: m.workspaceId, actorId: m.id, action: "member.invited", entity: "user", entityId: userId, data: { email, role } });
    refresh();
    return { ok: true, message: error ? `${email} ya tenía cuenta: agregado como ${role}.` : `Invitación enviada a ${email}.` };
  } catch (e) {
    return fail(e);
  }
}

export async function changeRole(_: TeamState, fd: FormData): Promise<TeamState> {
  try {
    const m = await requireRole(["admin"]);
    const userId = String(fd.get("userId"));
    const role = String(fd.get("role"));
    if (!ROLES.includes(role)) return { ok: false, message: "Rol inválido." };
    const admin = createAdminClient();
    if (userId === m.id && role !== "admin") {
      const { count } = await admin.from("workspace_members").select("user_id", { count: "exact", head: true }).eq("workspace_id", m.workspaceId).eq("role", "admin");
      if ((count ?? 0) <= 1) return { ok: false, message: "Tiene que quedar al menos un admin." };
    }
    if (fd.get("remove") === "1") {
      if (userId === m.id) return { ok: false, message: "No podés quitarte a vos mismo." };
      await admin.from("workspace_members").delete().eq("workspace_id", m.workspaceId).eq("user_id", userId);
    } else {
      await admin.from("workspace_members").update({ role }).eq("workspace_id", m.workspaceId).eq("user_id", userId);
    }
    await audit(admin, { workspaceId: m.workspaceId, actorId: m.id, action: fd.get("remove") === "1" ? "member.removed" : "member.role_changed", entity: "user", entityId: userId, data: { role } });
    refresh();
    return { ok: true, message: "Actualizado." };
  } catch (e) {
    return fail(e);
  }
}
