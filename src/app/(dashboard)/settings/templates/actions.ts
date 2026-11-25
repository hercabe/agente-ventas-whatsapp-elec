"use server";

import { refresh } from "next/cache";
import { audit } from "@/lib/audit";
import { ForbiddenError, requireRole } from "@/lib/auth";
import { getIntegration } from "@/lib/integrations/store";
import { createAdminClient } from "@/lib/supabase/admin";
import { createTemplate, listTemplates } from "@/lib/ycloud/client";
import { BASE_TEMPLATES, toComponents, validateTemplate, type TemplateDraft } from "@/lib/whatsapp/templates";

export type TplState = { ok: boolean; message: string } | undefined;
const fail = (e: unknown): TplState => ({ ok: false, message: e instanceof ForbiddenError || e instanceof Error ? e.message : "Error inesperado" });

async function ycloud(workspaceId: string) {
  const admin = createAdminClient();
  const { secret, meta } = await getIntegration(admin, workspaceId, "ycloud");
  const wabaId = String(meta.wabaId ?? "");
  if (!wabaId) throw new Error("Falta el WABA id: reconectá YCloud (npm run ycloud:connect).");
  return { admin, apiKey: secret, wabaId };
}

async function submit(workspaceId: string, userId: string, draft: TemplateDraft & { purpose: string | null }) {
  const errors = validateTemplate(draft);
  if (errors.length) throw new Error(errors.join(" "));
  const { admin, apiKey, wabaId } = await ycloud(workspaceId);
  const components = toComponents(draft);
  const r = await createTemplate(apiKey, { wabaId, name: draft.name, language: draft.language, category: draft.category, components });
  await admin.from("templates").upsert(
    {
      workspace_id: workspaceId,
      name: draft.name,
      language: draft.language,
      category: draft.category,
      components,
      purpose: draft.purpose,
      status: r.status ?? "PENDING",
      ycloud_id: r.id ?? null,
      rejection_reason: null,
      synced_at: new Date().toISOString(),
    },
    { onConflict: "workspace_id,name,language" },
  );
  await audit(admin, { workspaceId, actorId: userId, action: "template.submitted", entity: "template", entityId: draft.name });
}

export async function createTemplateAction(_: TplState, fd: FormData): Promise<TplState> {
  try {
    const m = await requireRole(["admin"]);
    const body = String(fd.get("body") ?? "");
    const draft = {
      name: String(fd.get("name") ?? "").trim(),
      language: "es",
      category: (String(fd.get("category")) || "UTILITY") as TemplateDraft["category"],
      body,
      examples: String(fd.get("examples") ?? "").split("|").map((s) => s.trim()).filter(Boolean),
      quickReplies: String(fd.get("quickReplies") ?? "").split("|").map((s) => s.trim()).filter(Boolean),
      footer: String(fd.get("footer") ?? "").trim() || undefined,
      purpose: String(fd.get("purpose") ?? "") || null,
    };
    await submit(m.workspaceId, m.id, draft);
    refresh();
    return { ok: true, message: "Template enviado a validación de Meta." };
  } catch (e) {
    return fail(e);
  }
}

export async function createBaseTemplates(): Promise<TplState> {
  try {
    const m = await requireRole(["admin"]);
    const results: string[] = [];
    for (const t of BASE_TEMPLATES) {
      try {
        await submit(m.workspaceId, m.id, t);
        results.push(`${t.name}: enviado`);
      } catch (e) {
        results.push(`${t.name}: ${(e as Error).message}`);
      }
    }
    refresh();
    return { ok: true, message: results.join(" · ") };
  } catch (e) {
    return fail(e);
  }
}

export async function syncTemplates(): Promise<TplState> {
  try {
    const m = await requireRole(["admin"]);
    const { admin, apiKey, wabaId } = await ycloud(m.workspaceId);
    const { items } = await listTemplates(apiKey, wabaId);
    const purposes = new Map(BASE_TEMPLATES.map((t) => [t.name, t.purpose]));
    const { data: existing } = await admin.from("templates").select("name, language, purpose").eq("workspace_id", m.workspaceId);
    const keep = new Map((existing ?? []).map((t) => [`${t.name}:${t.language}`, t.purpose]));
    for (const t of items) {
      await admin.from("templates").upsert(
        {
          workspace_id: m.workspaceId,
          name: t.name,
          language: t.language,
          category: ["UTILITY", "MARKETING", "AUTHENTICATION"].includes(t.category) ? t.category : "UTILITY",
          components: t.components ?? [],
          status: t.status,
          rejection_reason: t.reason ?? null,
          ycloud_id: t.id ?? null,
          purpose: keep.get(`${t.name}:${t.language}`) ?? purposes.get(t.name) ?? null,
          synced_at: new Date().toISOString(),
        },
        { onConflict: "workspace_id,name,language" },
      );
    }
    refresh();
    return { ok: true, message: `${items.length} templates sincronizados.` };
  } catch (e) {
    return fail(e);
  }
}

export async function setTemplatePurpose(_: TplState, fd: FormData): Promise<TplState> {
  try {
    const m = await requireRole(["admin"]);
    const admin = createAdminClient();
    await admin.from("templates").update({ purpose: String(fd.get("purpose") || "") || null }).eq("id", String(fd.get("id"))).eq("workspace_id", m.workspaceId);
    refresh();
    return { ok: true, message: "Uso actualizado." };
  } catch (e) {
    return fail(e);
  }
}
