"use server";

import { refresh } from "next/cache";
import { audit } from "@/lib/audit";
import { ForbiddenError, requireRole } from "@/lib/auth";
import { getIntegration } from "@/lib/integrations/store";
import { createAdminClient } from "@/lib/supabase/admin";
import { createTemplate, listTemplates } from "@/lib/ycloud/client";
import { aggregateTemplateStatus } from "@/lib/whatsapp/template-status";
import { BASE_TEMPLATES, toComponents, validateTemplate, type TemplateDraft } from "@/lib/whatsapp/templates";

export type TplState = { ok: boolean; message: string } | undefined;
const fail = (e: unknown): TplState => ({ ok: false, message: e instanceof ForbiddenError || e instanceof Error ? e.message : "Error inesperado" });

// Todas las cuentas de Meta (WABA) de los números activos: con varios números, las plantillas
// tienen que existir en cada una para poder usarse desde cualquier número.
async function ycloud(workspaceId: string) {
  const admin = createAdminClient();
  const { secret, meta } = await getIntegration(admin, workspaceId, "ycloud");
  const { data: channels, error } = await admin.from("whatsapp_channels").select("ycloud_waba_id").eq("workspace_id", workspaceId).eq("active", true);
  if (error) throw new Error(error.message);
  const wabaIds = [...new Set([...(channels ?? []).map((c) => c.ycloud_waba_id), meta.wabaId].filter((x): x is string => typeof x === "string" && x.length > 0))];
  if (!wabaIds.length) throw new Error("Falta el WABA id: reconectá YCloud (npm run ycloud:connect).");
  return { admin, apiKey: secret, wabaIds };
}

async function submit(workspaceId: string, userId: string, draft: TemplateDraft & { purpose: string | null }) {
  const invalid = validateTemplate(draft);
  if (invalid.length) throw new Error(invalid.join(" "));
  const { admin, apiKey, wabaIds } = await ycloud(workspaceId);
  const components = toComponents(draft);
  const statuses: (string | undefined)[] = [];
  const byWaba: Record<string, string> = {};
  const errors: string[] = [];
  let ycloudId: string | null = null;
  for (const wabaId of wabaIds) {
    try {
      const r = await createTemplate(apiKey, { wabaId, name: draft.name, language: draft.language, category: draft.category, components });
      statuses.push(r.status ?? "PENDING");
      byWaba[wabaId] = r.status ?? "PENDING";
      ycloudId ??= r.id ?? null;
    } catch (e) {
      statuses.push(undefined);
      errors.push(wabaIds.length > 1 ? `WABA ${wabaId}: ${(e as Error).message}` : (e as Error).message);
    }
  }
  if (errors.length === wabaIds.length) throw new Error(errors.join(" · "));
  await admin.from("templates").upsert(
    {
      workspace_id: workspaceId,
      name: draft.name,
      language: draft.language,
      category: draft.category,
      components,
      purpose: draft.purpose,
      status: aggregateTemplateStatus(statuses),
      status_by_waba: byWaba,
      ycloud_id: ycloudId,
      rejection_reason: errors.length ? errors.join(" · ") : null,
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
    const { admin, apiKey, wabaIds } = await ycloud(m.workspaceId);
    const lists = await Promise.all(wabaIds.map((w) => listTemplates(apiKey, w).then((r) => r.items)));
    // Una fila por nombre+idioma, con el estado combinado de todas las WABA.
    const grouped = new Map<string, { item: (typeof lists)[number][number]; perWaba: (string | undefined)[]; reasons: string[] }>();
    lists.forEach((items, idx) => {
      for (const t of items) {
        const key = `${t.name}:${t.language}`;
        const g = grouped.get(key) ?? { item: t, perWaba: new Array<string | undefined>(wabaIds.length).fill(undefined), reasons: [] };
        g.perWaba[idx] = t.status;
        if (t.reason) g.reasons.push(t.reason);
        grouped.set(key, g);
      }
    });
    const purposes = new Map(BASE_TEMPLATES.map((t) => [t.name, t.purpose]));
    const { data: existing } = await admin.from("templates").select("name, language, purpose").eq("workspace_id", m.workspaceId);
    const keep = new Map((existing ?? []).map((t) => [`${t.name}:${t.language}`, t.purpose]));
    for (const { item: t, perWaba, reasons } of grouped.values()) {
      const missing = perWaba.filter((x) => x === undefined).length;
      await admin.from("templates").upsert(
        {
          workspace_id: m.workspaceId,
          name: t.name,
          language: t.language,
          category: ["UTILITY", "MARKETING", "AUTHENTICATION"].includes(t.category) ? t.category : "UTILITY",
          components: t.components ?? [],
          status: aggregateTemplateStatus(perWaba),
          status_by_waba: Object.fromEntries(wabaIds.flatMap((w, i) => (perWaba[i] ? [[w, perWaba[i]]] : []))),
          rejection_reason: [...reasons, ...(missing ? [`Falta crearla en ${missing} cuenta(s) de Meta: usá "Crear templates base" de nuevo.`] : [])].join(" · ") || null,
          ycloud_id: t.id ?? null,
          purpose: keep.get(`${t.name}:${t.language}`) ?? purposes.get(t.name) ?? null,
          synced_at: new Date().toISOString(),
        },
        { onConflict: "workspace_id,name,language" },
      );
    }
    refresh();
    return { ok: true, message: `${grouped.size} templates sincronizados${wabaIds.length > 1 ? ` en ${wabaIds.length} cuentas de Meta` : ""}.` };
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
