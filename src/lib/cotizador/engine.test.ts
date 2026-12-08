import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatResult } from "@/lib/openrouter/client";
import type { RequestCtx } from "./context";
import type { Opcion } from "./model/types";

// --- IA simulada y catálogo en memoria ---------------------------------------
const llm = vi.hoisted(() => ({ responses: [] as unknown[], requests: [] as unknown[] }));
vi.mock("@/lib/openrouter/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/openrouter/client")>()),
  chat: vi.fn(async (_key: string, req: unknown) => {
    llm.requests.push(req);
    const next = llm.responses.shift() as Partial<ChatResult["message"]>;
    return { id: "x", model: "test/model", message: { content: null, ...next }, finishReason: "stop", usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.01 }, latencyMs: 1 };
  }),
}));
vi.mock("@/lib/openrouter/usage", () => ({ recordRun: vi.fn(async () => {}) }));

const opt = (codigo: string, marca: string, o: Partial<Opcion> = {}): Opcion => ({
  product_id: `id-${codigo}`,
  codigo,
  descripcion: `Termomagnética bipolar 20 A ${marca}`,
  marca,
  unidad: "unidad",
  stock: 10,
  costo: 1000,
  costo_desactualizado: false,
  activo: true,
  origen: "busqueda",
  aprendido: 0,
  nota: null,
  ...o,
});
const CATALOGO: Record<string, Opcion> = {
  JEL20: opt("JEL20", "Jeluz", { costo: 5000, stock: 5 }),
  SIC20: opt("SIC20", "Sica", { costo: 4000, stock: 8 }),
  SIC32: opt("SIC32", "Sica", { descripcion: "Termomagnética bipolar 32 A", costo: 4500 }),
  ABB20: opt("ABB20", "ABB", { costo: 9000, stock: 0 }),
};
vi.mock("./context", () => ({
  CatalogoCotizador: class {
    async candidatos() {
      return [CATALOGO.JEL20, CATALOGO.SIC20, CATALOGO.SIC32, CATALOGO.ABB20];
    }
    async opciones(codigos: string[], origen = "busqueda") {
      return codigos.filter((c) => CATALOGO[c]).map((c) => ({ ...CATALOGO[c], origen }));
    }
    async buscar() {
      return Object.values(CATALOGO);
    }
  },
}));

const { generarPropuesta, chatTurn } = await import("./engine");

const env = { apiKey: "k", model: "test/model", fallbacks: [], workspaceId: "ws", admin: {} as never };
const ctx: RequestCtx = {
  workspaceId: "ws",
  request: { id: "req", estado: "en_cotizacion", renglones: [{ id: "r1", texto_cliente: "térmica 2x20", cantidad: 2, unidad: null, notas: null }], texto_original: null, adjuntos_texto: [], indicaciones_cambio: null, contact_id: "c1", recibido_at: "2026-12-06T00:00:00Z" },
  contacto: { id: "c1", nombre: "Juan", razon_social: null, tipo_cliente: "electricista" },
  anterior: null,
  historial: [],
  reglas: ["En térmicas preferir curva C"],
  marcas: ["Jeluz", "Sica"],
};

beforeEach(() => {
  llm.responses = [];
  llm.requests = [];
});

describe("generarPropuesta", () => {
  it("deja solo los equivalentes técnicos (todas las marcas) y recomienda por stock y luego la más barata", async () => {
    llm.responses.push(
      { content: JSON.stringify({ renglones: [{ id: "r1", interpretacion: "Interruptor termomagnético bipolar 20 A", busquedas: ["termomagnetica bipolar 20"], cantidad: 2, unidad: null, dudas: null }], nuevos: [] }) },
      { content: JSON.stringify({ renglones: [{ id: "r1", opciones: [{ codigo: "JEL20", nota: null }, { codigo: "SIC20", nota: null }, { codigo: "ABB20", nota: "sin stock" }, { codigo: "INVENTADO", nota: null }], confianza: "alta", cantidad: 2, dudas: null }] }) },
    );
    const { propuesta, cost } = await generarPropuesta(env, {} as never, ctx);
    const r = propuesta.renglones[0];
    // SIC32 (32 A) quedó afuera; el código inventado por la IA se ignora.
    expect(r.opciones.map((o) => o.codigo)).toEqual(["SIC20", "JEL20", "ABB20"]);
    // Con stock en ambas, gana la más barata: Sica.
    expect(r).toMatchObject({ elegido: "SIC20", recomendado: "SIC20", confianza: "alta", cantidad: 2, interpretacion: "Interruptor termomagnético bipolar 20 A" });
    expect(cost).toBeCloseTo(0.02);
    // La IA nunca recibe costos para elegir equivalentes.
    expect(JSON.stringify(llm.requests[1])).not.toContain("5000");
  });
});

describe("chatTurn", () => {
  it("traduce el pedido a operaciones: elige otra marca (no la más barata), agrega renglón y propone regla", async () => {
    llm.responses.push(
      { content: JSON.stringify({ renglones: [{ id: "r1", interpretacion: "TM 2x20", busquedas: [], cantidad: 2, unidad: null, dudas: null }], nuevos: [] }) },
      { content: JSON.stringify({ renglones: [{ id: "r1", opciones: [{ codigo: "JEL20", nota: null }, { codigo: "SIC20", nota: null }], confianza: "alta", cantidad: 2, dudas: null }] }) },
    );
    const { propuesta } = await generarPropuesta(env, {} as never, ctx);

    llm.responses.push(
      { content: null, tool_calls: [{ id: "t1", type: "function", function: { name: "buscar_productos", arguments: JSON.stringify({ texto: "sica 32" }) } }] },
      {
        content: null,
        tool_calls: [
          {
            id: "t2",
            type: "function",
            function: {
              name: "aplicar_cambios",
              arguments: JSON.stringify({
                respuesta: "Listo, pasé a Jeluz y agregué la térmica Sica de 32 A.",
                operaciones: [{ tipo: "elegir", renglon: 1, codigo: "JEL20", cantidad: null, texto: null }],
                nuevos_renglones: [{ texto_cliente: "térmica 2x32", cantidad: 1, codigos: ["SIC32"] }],
                regla_propuesta: "En térmicas, preferir Sica",
              }),
            },
          },
        ],
      },
    );
    const t = await chatTurn(env, {} as never, ctx, propuesta, [], "en esta usá Jeluz y sumá una 2x32");
    expect(t.propuesta.renglones[0].elegido).toBe("JEL20");
    expect(t.propuesta.renglones[1]).toMatchObject({ texto_cliente: "térmica 2x32", elegido: "SIC32", cantidad: 1 });
    expect(t.reglaPropuesta).toBe("En térmicas, preferir Sica");
    expect(t.cambios.length).toBeGreaterThanOrEqual(2);
    expect(t.respuesta).toContain("Sica");
  });

  it("si la IA pide un código que no existe, lo informa sin romper la tabla", async () => {
    const base = { version: 1 as const, generado_at: "", modelo: null, renglones: [{ id: "r1", texto_cliente: "x", cantidad: 1, unidad: null, interpretacion: null, opciones: [CATALOGO.JEL20], elegido: "JEL20", recomendado: "JEL20", descartados: [], confianza: "media" as const, dudas: null, quitado: false }] };
    llm.responses.push({
      content: null,
      tool_calls: [{ id: "t", type: "function", function: { name: "aplicar_cambios", arguments: JSON.stringify({ respuesta: "Hecho.", operaciones: [{ tipo: "elegir", renglon: 1, codigo: "NOEXISTE", cantidad: null, texto: null }], nuevos_renglones: [], regla_propuesta: null }) } }],
    });
    const t = await chatTurn(env, {} as never, ctx, base, [], "usá NOEXISTE");
    expect(t.propuesta.renglones[0].elegido).toBe("JEL20");
    expect(t.respuesta).toContain("No se pudo");
  });
});
