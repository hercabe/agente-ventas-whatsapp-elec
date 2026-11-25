import { describe, expect, it } from "vitest";
import { buildApprovedSnapshot, splitWhatsAppText, type SnapshotInput } from "./render";

const input: SnapshotInput = {
  numero: 12,
  revision: 1,
  actualizado: false,
  fecha: new Date("2026-11-22T15:00:00Z"),
  negocio: { nombre: "Eléctrica Demo" },
  cliente: { nombre: "Juan Pérez", razon_social: null, cuit: null },
  lineas: [
    { codigo: "CU25CE", descripcion: "Cable unipolar 2,5 mm² celeste", unidad: "metro", cantidad: 100, precio_unitario: "1274.65", subtotal: "127465", es_alternativa: false, sin_stock: false },
    { codigo: "TM2X20C", descripcion: "Termomagnética bipolar 20 A", unidad: "unidad", cantidad: 2, precio_unitario: 24050, subtotal: 48100, sin_stock: true },
    { codigo: "TM2X20CS", descripcion: "Termomagnética bipolar 20 A (Sica)", unidad: "unidad", cantidad: 2, precio_unitario: 16770, subtotal: 33540, es_alternativa: true },
  ],
  iva_modo: "mas_iva",
  iva_pct: 21,
  neto: 175565,
  iva: 36868.65,
  total: 212433.65,
  validez_hasta: "2026-11-29",
  condiciones: "Retira en local. Transferencia o efectivo.",
};

describe("buildApprovedSnapshot / renderQuoteMessage", () => {
  it("arma el mensaje con número, líneas, IVA, total, validez y condiciones", () => {
    const s = buildApprovedSnapshot(input);
    const msg = s.mensajes.join("\n");
    expect(msg).toContain("*Presupuesto #12*");
    expect(msg).toContain("Cliente: Juan Pérez");
    expect(msg).toContain("Válido hasta el 29/11/2026");
    expect(msg).toContain("100 metro × $ 1.274,65 + IVA = $ 127.465,00");
    expect(msg).toContain("_(a pedido)_");
    expect(msg).toContain("no incluidas en el total");
    expect(msg).toContain("IVA 21%: $ 36.868,65");
    expect(msg).toContain("*Total: $ 212.433,65*");
    expect(msg).toContain("Condiciones: Retira en local.");
    expect(s.lineas[0].precio_unitario).toBe(1274.65);
  });

  it("IVA incluido muestra total final sin desglose", () => {
    const s = buildApprovedSnapshot({ ...input, iva_modo: "iva_incluido" });
    const msg = s.mensajes[0];
    expect(msg).toContain("*Total (IVA incluido): $ 212.433,65*");
    expect(msg).not.toContain("+ IVA");
  });

  it("revisión reenviada se marca (actualizado)", () => {
    expect(buildApprovedSnapshot({ ...input, revision: 2, actualizado: true }).mensajes[0]).toContain("*Presupuesto #12* (actualizado)");
  });

  it("NUNCA incluye costos, markup, margen ni lista", () => {
    const s = buildApprovedSnapshot({ ...input, ...({ costo_total: 1, markup_pct: 30, price_list_name: "Lista 7" } as object) });
    const json = JSON.stringify(s).toLowerCase();
    for (const k of ["costo", "markup", "margen", "lista", "price_list"]) expect(json).not.toContain(k);
  });

  it("parte mensajes largos en trozos ≤ 4000", () => {
    const many = { ...input, lineas: Array.from({ length: 120 }, (_, i) => ({ ...input.lineas[0], codigo: `C${i}` })) };
    const s = buildApprovedSnapshot(many);
    expect(s.mensajes.length).toBeGreaterThan(1);
    expect(s.mensajes.every((m) => m.length <= 4000)).toBe(true);
    expect(s.mensajes.join("\n")).toContain("*Total:");
  });

  it("splitWhatsAppText respeta líneas", () => {
    expect(splitWhatsAppText("a\nb\nc", 3)).toEqual(["a\nb", "c"]);
  });
});
