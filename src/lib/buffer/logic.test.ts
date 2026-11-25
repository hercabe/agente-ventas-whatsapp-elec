import { describe, expect, it } from "vitest";
import { combineBatchText, lastInteractiveId, type BatchMessage } from "./logic";

const m = (p: Partial<BatchMessage>): BatchMessage => ({ id: "x", type: "text", text: null, media_text: null, media: null, interactive: null, created_at: "2026-11-22T10:00:00Z", ...p });

describe("combineBatchText", () => {
  it("ordena y une texto, audio transcripto, OCR y botones", () => {
    const out = combineBatchText([
      m({ id: "3", text: "ah y 3 térmicas de 20", created_at: "2026-11-22T10:00:30Z" }),
      m({ id: "1", text: "hola necesito presupuesto", created_at: "2026-11-22T10:00:00Z" }),
      m({ id: "2", type: "image", text: "la lista", media: { mime: "image/jpeg", status: "processed" }, media_text: "10 m cable 2,5 celeste\n20 cajitas", created_at: "2026-11-22T10:00:10Z" }),
      m({ id: "4", type: "audio", media: { status: "processed" }, media_text: "y un disyuntor de 40", created_at: "2026-11-22T10:00:40Z" }),
    ]);
    expect(out.split("\n")).toEqual([
      "hola necesito presupuesto",
      "[Imagen (texto leído)]",
      "Texto: la lista",
      "10 m cable 2,5 celeste",
      "20 cajitas",
      "ah y 3 térmicas de 20",
      "[Audio transcripto]",
      "y un disyuntor de 40",
    ]);
  });

  it("marca media no legible y botones", () => {
    const out = combineBatchText([
      m({ type: "document", media: { filename: "pedido.pdf", status: "failed" } }),
      m({ type: "interactive", interactive: { kind: "button_reply", id: "tipo:empresa", title: "Empresa" }, created_at: "2026-11-22T10:01:00Z" }),
    ]);
    expect(out).toContain("[Documento: pedido.pdf]\n(no se pudo leer el archivo)");
    expect(out).toContain("[Botón] Empresa");
  });

  it("lastInteractiveId", () => {
    expect(lastInteractiveId([m({ interactive: { id: "tipo:empresa" } }), m({ text: "hola" })])).toBe("tipo:empresa");
    expect(lastInteractiveId([m({ text: "hola" })])).toBeNull();
  });
});
