import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { mapCatalogCsv } from "../../src/lib/catalog/csv";
import { createTestDb } from "./harness";

const ROOT = join(__dirname, "..", "..");
const WS = "00000000-0000-0000-0000-000000000001";
let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(readFileSync(join(ROOT, "supabase", "seed.sql"), "utf8"));
  const { rows } = mapCatalogCsv(readFileSync(join(ROOT, "supabase", "seed-data", "catalogo-ejemplo.csv"), "utf8"));
  await db.query("select * from import_products($1, $2::jsonb, 'catalogo-ejemplo.csv')", [WS, JSON.stringify(rows)]);
});

describe("seed + catálogo de ejemplo", () => {
  it("el seed crea el workspace con listas y reglas vigentes", async () => {
    const r = await db.query<{ n: number }>("select count(*)::int n from pricing_knowledge where workspace_id = $1 and estado = 'vigente'", [WS]);
    expect(r.rows[0].n).toBe(4);
    const l = await db.query<{ n: number }>("select count(*)::int n from price_lists where workspace_id = $1", [WS]);
    expect(l.rows[0].n).toBe(8);
  });

  // Búsquedas como las haría Claude tras normalizar la jerga del pedido.
  it.each([
    ["cable 2,5 celeste", "CU25CE"],
    ["termomagnetico bipolar 20 A", "TM2X20C"],
    ["interruptor diferencial 40", "DIF2X40"],
    ["caja de embutir rectangular", "CAJEMB"],
    ["corrugado 3/4", "CORR34"],
    ["toma doble", "TOMA2P"],
    ["llave un punto", "LLAV1P"],
    ["termomagnetico unipolar 16", "TM1X16C"],
  ])("search_products('%s') → %s entre los 2 primeros", async (q, codigo) => {
    const r = await db.query<{ codigo: string }>("select codigo from search_products($1, $2, 5)", [WS, q]);
    expect(r.rows.slice(0, 2).map((x) => x.codigo)).toContain(codigo);
  });
});
