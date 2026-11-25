import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { normalizeSearchText } from "../../src/lib/text/normalize";
import { asService, asUser, createTestDb, createUser, expectError } from "./harness";

let db: PGlite;
let ws: string;
let admin: string, vendedor: string, viewer: string;

const ROWS = [
  { codigo: "123456", descripcion: "Cable unipolar 2,5 mm² celeste", marca: "Prysmian", categoria: "Cables", unidad: "metro", multiplo: 100, stock: 300, costo: 100 },
  { codigo: "789012", descripcion: "Interruptor termomagnético bipolar 20 A curva C", marca: "Schneider", categoria: "Protecciones", stock: 0, costo: 5000 },
  { codigo: "555000", descripcion: "Caja de embutir rectangular", categoria: "Cajas", stock: 50, costo: 80 },
  { codigo: "", descripcion: "fila inválida" },
];

beforeAll(async () => {
  db = await createTestDb();
  ws = (await db.query<{ id: string }>(
    "insert into workspaces (name, slug) values ('Demo', 'demo') returning id",
  )).rows[0].id;
  admin = await createUser(db, "admin@test.dev");
  vendedor = await createUser(db, "vendedor@test.dev");
  viewer = await createUser(db, "viewer@test.dev");
  await db.query(
    `insert into workspace_members (workspace_id, user_id, role) values ($1,$2,'admin'),($1,$3,'vendedor'),($1,$4,'viewer')`,
    [ws, admin, vendedor, viewer],
  );
  // Import real (como service_role, igual que el script) — persiste fuera del rollback.
  await db.query("select * from import_products($1, $2::jsonb, 'test.csv')", [ws, JSON.stringify(ROWS)]);
});

describe("catálogo y precios", () => {
  it("al crear un workspace se generan las 8 listas y los settings", async () => {
    const lists = await db.query<{ nombre: string; markup_pct: string; aviso_sin_margen: boolean }>(
      "select nombre, markup_pct, aviso_sin_margen from price_lists where workspace_id = $1 order by orden",
      [ws],
    );
    expect(lists.rows.map((r) => Number(r.markup_pct))).toEqual([40, 50, 60, 70, 15, 20, 30, 0]);
    expect(lists.rows[7].aviso_sin_margen).toBe(true);
    const s = await db.query<{ iva_pct: string }>("select iva_pct from pricing_settings where workspace_id = $1", [ws]);
    expect(Number(s.rows[0].iva_pct)).toBe(21);
  });

  it("import_products ignora filas inválidas y guarda costos aparte", async () => {
    const n = await db.query<{ n: number }>("select count(*)::int n from products where workspace_id = $1", [ws]);
    expect(n.rows[0].n).toBe(3);
    const c = await db.query<{ n: number }>("select count(*)::int n from product_costs where workspace_id = $1", [ws]);
    expect(c.rows[0].n).toBe(3);
  });

  it("el viewer ve productos pero NO costos ni listas", async () => {
    const products = await asUser(db, viewer, (tx) => tx.query("select codigo from products"));
    expect(products.rows).toHaveLength(3);
    const costs = await asUser(db, viewer, (tx) => tx.query("select * from product_costs"));
    expect(costs.rows).toHaveLength(0);
    const lists = await asUser(db, viewer, (tx) => tx.query("select * from price_lists"));
    expect(lists.rows).toHaveLength(0);
  });

  it("el vendedor ve costos y listas pero no puede modificarlos", async () => {
    const costs = await asUser(db, vendedor, (tx) => tx.query("select * from product_costs"));
    expect(costs.rows).toHaveLength(3);
    const upd = await asUser(db, vendedor, (tx) =>
      tx.query("update price_lists set markup_pct = 99 where workspace_id = $1 returning id", [ws]),
    );
    expect(upd.rows).toHaveLength(0); // RLS filtra: no actualiza nada
  });

  it("solo admin puede importar catálogo", async () => {
    const msg = await expectError(
      asUser(db, vendedor, (tx) =>
        tx.query("select * from import_products($1, $2::jsonb)", [ws, JSON.stringify([{ codigo: "X1", descripcion: "x" }])]),
      ),
    );
    expect(msg).toMatch(/row-level security/);
    const ok = await asUser(db, admin, (tx) =>
      tx.query<{ filas_ok: number }>("select filas_ok from import_products($1, $2::jsonb)", [
        ws,
        JSON.stringify([{ codigo: "X1", descripcion: "x", costo: 1 }]),
      ]),
    );
    expect(ok.rows[0].filas_ok).toBe(1);
  });

  it("search_products encuentra con jerga, sin acentos y por código", async () => {
    const search = (q: string) =>
      asUser(db, viewer, (tx) =>
        tx.query<{ codigo: string }>("select codigo from search_products($1, $2)", [ws, q]),
      );
    expect((await search("cable 2,5 celeste")).rows[0]?.codigo).toBe("123456");
    expect((await search("termomagnetico 20A")).rows[0]?.codigo).toBe("789012");
    expect((await search("caja embutir")).rows[0]?.codigo).toBe("555000");
    expect((await search("789012")).rows[0]?.codigo).toBe("789012");
  });

  it("search_products no expone costos (no hay columna costo)", async () => {
    const r = await asService(db, (tx) => tx.query("select * from search_products($1, 'cable', 5)", [ws]));
    expect(Object.keys(r.rows[0] as object)).not.toContain("costo");
  });

  it("normalize_search_text (SQL) coincide con normalizeSearchText (TS)", async () => {
    const samples = ["  Cable  2,5 mm² CELESTE ", "Térmica Bipolar 2x20", "Caño 3/4\" ñandú", "Disyuntor 40A  30mA"];
    for (const s of samples) {
      const r = await db.query<{ n: string }>("select normalize_search_text($1) n", [s]);
      expect(r.rows[0].n).toBe(normalizeSearchText(s));
    }
  });
});
