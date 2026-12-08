import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { registerRequestLines } from "./requests";

/** Cliente Supabase mínimo: devuelve `open` en la búsqueda y registra updates, inserts y RPCs. */
function fakeAdmin(open: Record<string, unknown> | null) {
  const calls = { updates: [] as unknown[], rpcs: [] as { fn: string; args: Record<string, unknown> }[], inserts: [] as unknown[] };
  const chain = (result: unknown) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "order", "limit"]) q[m] = () => q;
    q.maybeSingle = async () => ({ data: result, error: null });
    q.single = async () => ({ data: result, error: null });
    q.update = (row: unknown) => {
      calls.updates.push(row);
      return { eq: async () => ({ error: null }) };
    };
    q.insert = (row: unknown) => {
      calls.inserts.push(row);
      return Promise.resolve({ error: null });
    };
    return q;
  };
  const admin = {
    from: vi.fn(() => chain(open)),
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      calls.rpcs.push({ fn, args });
      return { data: null, error: null };
    }),
  } as unknown as SupabaseClient;
  return { admin, calls };
}

const base = { workspaceId: "ws", contactId: "c1", conversationId: "cv1", textoOriginal: "Necesito 10u térmicas 2x20a y bastidores 30u" };
const lines = [
  { texto_cliente: "térmicas 2x20a", cantidad: 10, unidad: "u", notas: null },
  { texto_cliente: "bastidores", cantidad: 30, unidad: null, notas: null },
];

describe("registerRequestLines", () => {
  it("si el pedido ya tenía presupuesto sin aprobar, suma los ítems y lo devuelve a Por cotizar", async () => {
    const { admin, calls } = fakeAdmin({ id: "req1", estado: "cotizado", renglones: [{ id: "a", texto_cliente: "2 térmicas 2x25", batch_id: "b0" }], adjuntos: [], texto_original: "x", quotes: [{ id: "q2", estado: "listo_para_aprobar" }] });
    const r = await registerRequestLines(admin, { ...base, batchId: "b1", lines });
    expect(r).toMatchObject({ requestId: "req1", created: false, added: 2, postCotizacion: true });
    expect((calls.updates[0] as { renglones: unknown[] }).renglones).toHaveLength(3);
    expect(calls.rpcs).toEqual([
      { fn: "request_quote_changes", args: { p_quote_id: "q2", p_indicaciones: "El cliente agregó por WhatsApp: 10 u térmicas 2x20a; 30 bastidores. Sumalos al presupuesto.", p_user: null } },
    ]);
  });

  it("si el pedido todavía no se cotizó, solo suma los ítems (sin pedir cambios)", async () => {
    const { admin, calls } = fakeAdmin({ id: "req1", estado: "pendiente_cotizar", renglones: [], adjuntos: [], texto_original: null, quotes: [] });
    const r = await registerRequestLines(admin, { ...base, batchId: "b1", lines });
    expect(r.postCotizacion).toBe(false);
    expect(calls.rpcs).toEqual([]);
  });

  it("el mismo lote no se suma dos veces", async () => {
    const { admin, calls } = fakeAdmin({ id: "req1", estado: "cotizado", renglones: [{ id: "a", texto_cliente: "x", batch_id: "b1" }], adjuntos: [], texto_original: null, quotes: [{ id: "q2", estado: "listo_para_aprobar" }] });
    const r = await registerRequestLines(admin, { ...base, batchId: "b1", lines });
    expect(r.added).toBe(0);
    expect(calls.updates).toEqual([]);
    expect(calls.rpcs).toEqual([]);
  });
});
