/**
 * Conecta YCloud: guarda la API key cifrada, registra el número y crea el webhook.
 *
 *   read -rs "YCLOUD_API_KEY?API key de YCloud: " && export YCLOUD_API_KEY
 *   npm run ycloud:connect -- --phone +5491100000000 --base-url https://tu-app.vercel.app [--coexistence]
 *
 * Requiere APP_ENCRYPTION_KEY y APP_BASE_URL (o --base-url, URL pública: Vercel o túnel).
 */
import { encryptSecret } from "../src/lib/crypto/secrets";
import { createWebhookEndpoint, listPhoneNumbers, YCLOUD_WEBHOOK_EVENTS } from "../src/lib/ycloud/client";
import { normalizePhone, phoneVariants } from "../src/lib/whatsapp/phone";
import { adminClient, parseArgs, requireVar } from "./_env";

async function main() {
  const { flags } = parseArgs();
  // Preferir la variable de entorno (no queda en el historial de la terminal).
  const apiKey = process.env.YCLOUD_API_KEY ?? (typeof flags["api-key"] === "string" ? flags["api-key"] : "");
  const phone = typeof flags.phone === "string" ? normalizePhone(flags.phone) : "";
  if (!apiKey || !phone) {
    console.error("Uso: YCLOUD_API_KEY=… npm run ycloud:connect -- --phone +549... [--base-url URL] [--coexistence]");
    process.exit(1);
  }
  const baseUrl = (typeof flags["base-url"] === "string" ? flags["base-url"] : requireVar("APP_BASE_URL")).replace(/\/$/, "");
  const encKey = requireVar("APP_ENCRYPTION_KEY");
  const supabase = adminClient();

  const { data: wss, error } = await supabase.from("workspaces").select("id, name");
  if (error) throw error;
  if (wss?.length !== 1) throw new Error("Debe existir exactamente un workspace (v1)");
  const ws = wss[0];

  const numbers = await listPhoneNumbers(apiKey);
  // Acepta el número con o sin el 9 de móviles argentinos; se usa el formato exacto de YCloud.
  const n = numbers.items.find((x) => phoneVariants(x.phoneNumber).includes(phone) || phoneVariants(phone).includes(normalizePhone(x.phoneNumber)));
  if (!n) throw new Error(`El número ${phone} no está en la cuenta de YCloud. Disponibles: ${numbers.items.map((x) => x.phoneNumber).join(", ")}`);
  const ycloudPhone = normalizePhone(n.phoneNumber);
  console.log(`✓ Número ${ycloudPhone} (${n.verifiedName ?? "sin nombre"}) · WABA ${n.wabaId} · ${n.status ?? ""}`);

  await supabase.from("integrations").upsert(
    { workspace_id: ws.id, provider: "ycloud", sealed: encryptSecret(apiKey, encKey), meta: { phone: ycloudPhone, wabaId: n.wabaId }, status: "connected" },
    { onConflict: "workspace_id,provider" },
  );

  const { data: ch, error: chErr } = await supabase
    .from("whatsapp_channels")
    .upsert(
      { workspace_id: ws.id, phone_e164: ycloudPhone, ycloud_waba_id: n.wabaId, display_name: n.verifiedName ?? null, coexistence: Boolean(flags.coexistence) },
      { onConflict: "phone_e164" },
    )
    .select("id, webhook_endpoint_key")
    .single();
  if (chErr) throw chErr;

  const url = `${baseUrl}/api/webhooks/ycloud/${ch.webhook_endpoint_key}`;
  const events = [...YCLOUD_WEBHOOK_EVENTS, ...(flags.coexistence ? ["whatsapp.smb.message.created"] : [])];
  const endpoint = await createWebhookEndpoint(apiKey, { url, enabledEvents: events, description: `agente-ventas ${ws.name}` });
  await supabase
    .from("whatsapp_channels")
    .update({ webhook_endpoint_id: endpoint.id, webhook_secret_sealed: encryptSecret(endpoint.secret, encKey) })
    .eq("id", ch.id);

  console.log(`✓ Webhook registrado: ${url}`);
  console.log(`  Eventos: ${events.join(", ")}`);
  console.log("  Mandá un WhatsApp al número para probar (con WHATSAPP_SEND_MODE=live para que el bot responda de verdad).");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
