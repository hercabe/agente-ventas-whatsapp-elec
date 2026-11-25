import { createHmac, timingSafeEqual } from "node:crypto";

// Verificación de firma de webhooks YCloud.
// Header: `YCloud-Signature: t=<unix seconds>,s=<hex>` ; s = HMAC-SHA256(secret, `${t}.${rawBody}`)
// Siempre sobre el body CRUDO (req.text()), nunca sobre JSON re-serializado.

export function parseSignatureHeader(header: string | null): { t: number; s: string } | null {
  if (!header) return null;
  const parts = Object.fromEntries(
    header.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  );
  const t = Number(parts.t);
  if (!Number.isFinite(t) || !parts.s || !/^[0-9a-f]+$/i.test(parts.s)) return null;
  return { t, s: parts.s.toLowerCase() };
}

export function signYCloudPayload(rawBody: string, secret: string, t: number): string {
  return createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
}

export function verifyYCloudSignature(
  rawBody: string,
  header: string | null,
  secret: string,
  opts: { toleranceSec?: number; nowSec?: number } = {},
): { ok: true } | { ok: false; reason: "missing" | "malformed" | "expired" | "mismatch" } {
  if (!header) return { ok: false, reason: "missing" };
  const parsed = parseSignatureHeader(header);
  if (!parsed) return { ok: false, reason: "malformed" };
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - parsed.t) > (opts.toleranceSec ?? 300)) return { ok: false, reason: "expired" };
  const expected = Buffer.from(signYCloudPayload(rawBody, secret, parsed.t), "hex");
  const got = Buffer.from(parsed.s, "hex");
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return { ok: false, reason: "mismatch" };
  return { ok: true };
}
