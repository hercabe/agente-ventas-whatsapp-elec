// Cliente HTTP mínimo de YCloud (https://api.ycloud.com/v2, header X-API-Key).
import type { YCloudSendBody } from "./types";

const BASE = "https://api.ycloud.com/v2";

export class YCloudError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
    readonly whatsappCode: number | null,
    readonly retryAfterSec: number | null,
  ) {
    super(message);
    this.name = "YCloudError";
  }
  /** 429 / 5xx / red → reintentable. 4xx de validación o de Meta → no. */
  get retryable(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

export async function ycloudFetch<T>(apiKey: string, path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { "X-API-Key": apiKey, "Content-Type": "application/json", Accept: "application/json", ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(init.timeoutMs ?? 15_000),
    });
  } catch (e) {
    throw new YCloudError(`YCloud no respondió: ${(e as Error).message}`, 0, "NETWORK", null, null);
  }
  const text = await res.text();
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const err = (json.error ?? {}) as { code?: string; message?: string; whatsappApiError?: { code?: number; message?: string } };
    const retryAfter = Number(res.headers.get("retry-after"));
    throw new YCloudError(
      err.whatsappApiError?.message ?? err.message ?? `HTTP ${res.status}`,
      res.status,
      err.code ?? null,
      err.whatsappApiError?.code ?? null,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
    );
  }
  return json as T;
}

export type SendResult = { id: string; wamid?: string; status: string };

/** Envío síncrono (devuelve el error de Meta en el acto). externalId = id de nuestro outbox. */
export function sendDirectly(apiKey: string, args: { from: string; to: string; externalId: string; body: YCloudSendBody }) {
  return ycloudFetch<SendResult>(apiKey, "/whatsapp/messages/sendDirectly", {
    method: "POST",
    body: JSON.stringify({ from: args.from, to: args.to, externalId: args.externalId, ...args.body }),
  });
}

export function createWebhookEndpoint(apiKey: string, args: { url: string; enabledEvents: string[]; description?: string }) {
  return ycloudFetch<{ id: string; secret: string; status: string }>(apiKey, "/webhookEndpoints", {
    method: "POST",
    body: JSON.stringify(args),
  });
}

export function listPhoneNumbers(apiKey: string) {
  return ycloudFetch<{ items: { phoneNumber: string; wabaId: string; verifiedName?: string; status?: string; qualityRating?: string }[] }>(
    apiKey,
    "/whatsapp/phoneNumbers?limit=50",
  );
}

/** Descarga media inbound. El link firmado sirve sin auth unos minutos; después requiere X-API-Key. */
export class MediaTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`El archivo supera el máximo de ${Math.round(maxBytes / 1024 / 1024)} MB`);
    this.name = "MediaTooLargeError";
  }
}

export async function downloadMedia(link: string, apiKey: string, maxBytes: number): Promise<{ bytes: ArrayBuffer; contentType: string | null }> {
  let res = await fetch(link, { signal: AbortSignal.timeout(30_000) });
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    res = await fetch(link, { headers: { "X-API-Key": apiKey }, signal: AbortSignal.timeout(30_000) });
  }
  if (!res.ok) throw new YCloudError(`Descarga de media falló: HTTP ${res.status}`, res.status, null, null, null);
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel();
    throw new MediaTooLargeError(maxBytes);
  }
  // Se lee por partes: si el servidor no declara el tamaño (o miente), se corta al pasar el máximo.
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (res.body) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new MediaTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  return { bytes: bytes.buffer, contentType: res.headers.get("content-type") };
}

export const YCLOUD_WEBHOOK_EVENTS = [
  "whatsapp.inbound_message.received",
  "whatsapp.message.updated",
  "whatsapp.template.reviewed",
  "whatsapp.smb.message.echoes",
];

export type YCloudTemplateItem = {
  id?: string;
  name: string;
  language: string;
  category: string;
  status: string;
  reason?: string;
  components?: unknown[];
};

export function createTemplate(apiKey: string, body: { wabaId: string; name: string; language: string; category: string; components: unknown[] }) {
  return ycloudFetch<YCloudTemplateItem>(apiKey, "/whatsapp/templates", { method: "POST", body: JSON.stringify(body) });
}

export function listTemplates(apiKey: string, wabaId: string) {
  return ycloudFetch<{ items: YCloudTemplateItem[] }>(apiKey, `/whatsapp/templates?filter.wabaId=${encodeURIComponent(wabaId)}&limit=100`);
}

export function deleteTemplate(apiKey: string, wabaId: string, name: string, language: string) {
  return ycloudFetch<unknown>(apiKey, `/whatsapp/templates/${encodeURIComponent(wabaId)}/${encodeURIComponent(name)}/${encodeURIComponent(language)}`, { method: "DELETE" });
}
