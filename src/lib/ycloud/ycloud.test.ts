import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeYCloudEvent } from "./normalize";
import { signYCloudPayload, verifyYCloudSignature } from "./signature";

const fixture = (n: string) => readFileSync(join(__dirname, "..", "..", "..", "tests", "fixtures", "ycloud", `${n}.json`), "utf8");

describe("verifyYCloudSignature", () => {
  const secret = "whsec_test";
  const body = fixture("inbound-text");
  const now = 1_790_000_000;
  const header = `t=${now},s=${signYCloudPayload(body, secret, now)}`;

  it("acepta firma válida", () => expect(verifyYCloudSignature(body, header, secret, { nowSec: now })).toEqual({ ok: true }));
  it("rechaza body alterado", () =>
    expect(verifyYCloudSignature(body.replace("hola", "chau"), header, secret, { nowSec: now })).toEqual({ ok: false, reason: "mismatch" }));
  it("rechaza otra clave", () => expect(verifyYCloudSignature(body, header, "whsec_otro", { nowSec: now }).ok).toBe(false));
  it("rechaza timestamp viejo (replay)", () =>
    expect(verifyYCloudSignature(body, header, secret, { nowSec: now + 301 })).toEqual({ ok: false, reason: "expired" }));
  it("rechaza header faltante o mal formado", () => {
    expect(verifyYCloudSignature(body, null, secret)).toEqual({ ok: false, reason: "missing" });
    expect(verifyYCloudSignature(body, "garbage", secret)).toEqual({ ok: false, reason: "malformed" });
  });
});

describe("normalizeYCloudEvent", () => {
  it("texto", () => {
    const e = normalizeYCloudEvent(JSON.parse(fixture("inbound-text")));
    expect(e).toMatchObject({ kind: "inbound", msg: { from: "+5491155550001", profile_name: "Juan", type: "text", text: "hola, necesito presupuesto" } });
  });
  it("imagen con caption y teléfono sin '+'", () => {
    const e = normalizeYCloudEvent(JSON.parse(fixture("inbound-image")));
    expect(e).toMatchObject({ kind: "inbound", msg: { from: "+5491155550001", type: "image", text: "la lista", media: { mime: "image/jpeg", ycloud_media_id: "media_1", status: "pending" } } });
  });
  it("respuesta a botón interactivo", () => {
    const e = normalizeYCloudEvent(JSON.parse(fixture("inbound-button-reply")));
    expect(e).toMatchObject({ kind: "inbound", msg: { interactive: { kind: "button_reply", id: "tipo:electricista", title: "Electricista" }, reply_to_wamid: "wamid.question1" } });
  });
  it("quick reply de template", () => {
    const e = normalizeYCloudEvent(JSON.parse(fixture("inbound-template-button")));
    expect(e).toMatchObject({ kind: "inbound", msg: { interactive: { kind: "template_button", id: "ver_presupuesto" }, text: "Ver presupuesto" } });
  });
  it("estado fallido por ventana cerrada", () => {
    const e = normalizeYCloudEvent(JSON.parse(fixture("status-failed-window")));
    expect(e).toMatchObject({ kind: "status", status: "failed", errorCode: "131047", externalId: "8f6c3a5e-0000-4000-8000-000000000001" });
  });
  it("echo del celular (coexistencia)", () => {
    const e = normalizeYCloudEvent(JSON.parse(fixture("smb-echo")));
    expect(e).toMatchObject({ kind: "echo", msg: { to: "+5491155550001", text: "te llamo en 5", wamid: "wamid.echo1" } });
  });
  it("template revisado", () => {
    const e = normalizeYCloudEvent(JSON.parse(fixture("template-reviewed")));
    expect(e).toMatchObject({ kind: "template", name: "presupuesto_listo", status: "REJECTED", reason: "INVALID_FORMAT" });
  });
  it("eventos desconocidos se ignoran", () => {
    expect(normalizeYCloudEvent({ id: "x", type: "whatsapp.phone_number.quality_updated" }).kind).toBe("ignored");
  });
});
