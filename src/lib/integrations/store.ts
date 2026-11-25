import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret, encryptSecret, type Sealed } from "@/lib/crypto/secrets";
import { requireEnv } from "@/lib/env";

export type Provider = "ycloud" | "openrouter";

export type Integration = { secret: string; meta: Record<string, unknown>; status: string };

export class IntegrationNotConnectedError extends Error {
  constructor(provider: Provider) {
    super(`La integración ${provider} no está conectada`);
    this.name = "IntegrationNotConnectedError";
  }
}

/** Lee y descifra el token de una integración (requiere el cliente admin). */
export async function getIntegration(admin: SupabaseClient, workspaceId: string, provider: Provider): Promise<Integration> {
  const { data, error } = await admin
    .from("integrations")
    .select("sealed, meta, status")
    .eq("workspace_id", workspaceId)
    .eq("provider", provider)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.sealed || data.status !== "connected") throw new IntegrationNotConnectedError(provider);
  return {
    secret: decryptSecret(data.sealed as Sealed, requireEnv("APP_ENCRYPTION_KEY")),
    meta: (data.meta ?? {}) as Record<string, unknown>,
    status: data.status as string,
  };
}

export async function isConnected(admin: SupabaseClient, workspaceId: string, provider: Provider): Promise<boolean> {
  const { data } = await admin.from("integrations").select("status").eq("workspace_id", workspaceId).eq("provider", provider).maybeSingle();
  return data?.status === "connected";
}

export async function saveIntegration(
  admin: SupabaseClient,
  args: { workspaceId: string; provider: Provider; secret?: string; meta?: Record<string, unknown>; userId: string | null; status?: string },
) {
  const row: Record<string, unknown> = {
    workspace_id: args.workspaceId,
    provider: args.provider,
    updated_by: args.userId,
    updated_at: new Date().toISOString(),
    status: args.status ?? "connected",
    last_error: null,
  };
  if (args.secret) row.sealed = encryptSecret(args.secret, requireEnv("APP_ENCRYPTION_KEY"));
  if (args.meta) row.meta = args.meta;
  const { error } = await admin.from("integrations").upsert(row, { onConflict: "workspace_id,provider" });
  if (error) throw new Error(error.message);
}

export async function markIntegrationError(admin: SupabaseClient, workspaceId: string, provider: Provider, message: string) {
  await admin.from("integrations").update({ status: "error", last_error: message.slice(0, 1000) }).eq("workspace_id", workspaceId).eq("provider", provider);
}
