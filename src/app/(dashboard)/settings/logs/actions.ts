"use server";

import { refresh } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

export async function retryJob(_: unknown, fd: FormData): Promise<{ ok: boolean; message: string }> {
  const m = await requireRole(["admin"]);
  const admin = createAdminClient();
  const id = String(fd.get("jobId"));
  const { data } = await admin.from("jobs").select("id").eq("id", id).eq("workspace_id", m.workspaceId).maybeSingle();
  if (!data) return { ok: false, message: "Job no encontrado" };
  await admin.rpc("retry_dead_job", { p_job_id: id });
  refresh();
  return { ok: true, message: "Reencolado" };
}
