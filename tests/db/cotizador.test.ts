import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, commitAsUser, createTestDb, createUser, expectError } from "./harness";

let db: PGlite;
let ws: string, admin: string, vendedor: string, viewer: string, requestId: string;
const prod: Record<string, string> = {};

beforeAll(async () => {
  db = await createTestDb();
  ws = (await db.query<{ id: string }>("insert into workspaces (name, slug) values ('Demo','demo') returning id")).rows[0].id;
  admin = await createUser(db, "admin@test.dev");
  vendedor = await createUser(db, "vendedor@test.dev");
  viewer = await createUser(db, "viewer@test.dev");
  await db.query(
    "insert into workspace_members (workspace_id, user_id, role) values ($1,$2,'admin'),($1,$3,'vendedor'),($1,$4,'viewer')",
    [ws, admin, vendedor, viewer],
  );
  await db.query(`update pricing_settings set marca_prefijos = '{"JEL": "Jeluz", "SIC": "Sica", "SICX": "Sica Pro"}' where workspace_id = $1`, [ws]);
  await db.query("select * from import_products($1, $2::jsonb)", [
    ws,
    JSON.stringify([
      { codigo: "JEL2X20", descripcion: "Termomagnética bipolar 20 A", stock: 5, costo: 5000 },
      { codigo: "SIC2X20", descripcion: "Termomagnética bipolar 20 A", stock: 2, costo: 4000 },
      { codigo: "SICX2X20", descripcion: "Termomagnética bipolar 20 A", stock: 1, costo: 6000 },
      { codigo: "ABB2X20", descripcion: "Termomagnética bipolar 20 A", marca: "ABB", stock: 0, costo: 7000 },
      { codigo: "ZZZ1", descripcion: "Sin prefijo conocido", stock: 1, costo: 10 },
    ]),
  ]);
  for (const r of (await db.query<{ codigo: string; id: string }>("select codigo, id from products")).rows) prod[r.codigo] = r.id;
  const contact = (await db.query<{ id: string }>("insert into contacts (workspace_id, phone_e164, nombre) values ($1, '+5491100000001', 'Ana') returning id", [ws])).rows[0].id;
  requestId = (await db.query<{ id: string }>(
    `insert into quote_requests (workspace_id, contact_id, renglones, origen) values ($1, $2, '[{"id":"r1","texto_cliente":"térmica 2x20","cantidad":1}]', 'seed') returning id`,
    [ws, contact],
  )).rows[0].id;
});

describe("marca por prefijo de código", () => {
  it("se deduce al importar, gana el prefijo más largo y no pisa una marca explícita", async () => {
    const r = await db.query<{ codigo: string; marca: string | null }>("select codigo, marca from products order by codigo");
    const by = Object.fromEntries(r.rows.map((x) => [x.codigo, x.marca]));
    expect(by).toMatchObject({ JEL2X20: "Jeluz", SIC2X20: "Sica", SICX2X20: "Sica Pro", ABB2X20: "ABB", ZZZ1: null });
  });

  it("apply_brand_prefixes completa los que faltan y es solo admin", async () => {
    await db.query(`update pricing_settings set marca_prefijos = marca_prefijos || '{"ZZZ": "Genérica"}' where workspace_id = $1`, [ws]);
    expect(await expectError(asUser(db, vendedor, (tx) => tx.query("select apply_brand_prefixes($1)", [ws])))).toMatch(/Sin permiso/);
    const n = await commitAsUser(db, admin, (tx) => tx.query<{ apply_brand_prefixes: number }>("select apply_brand_prefixes($1)", [ws]));
    expect(n.rows[0].apply_brand_prefixes).toBe(1);
    const z = await db.query<{ marca: string }>("select marca from products where codigo = 'ZZZ1'");
    expect(z.rows[0].marca).toBe("Genérica");
  });

  it("brand_from_prefixes no se puede llamar por la API (ni siquiera un admin)", async () => {
    for (const u of [admin, vendedor]) {
      expect(await expectError(asUser(db, u, (tx) => tx.query("select brand_from_prefixes($1, 'JEL1')", [ws])))).toMatch(/permission denied/);
    }
  });
});

describe("alternativas entre marcas", () => {
  it("el vendedor confirma y descarta; el par se guarda ordenado y acumula", async () => {
    await commitAsUser(db, vendedor, (tx) =>
      tx.query("select register_alternatives($1, $2, $3::uuid[], $4::uuid[])", [ws, prod.JEL2X20, [prod.SIC2X20, prod.SICX2X20], [prod.ABB2X20]]),
    );
    await commitAsUser(db, vendedor, (tx) => tx.query("select register_alternatives($1, $2, $3::uuid[], '{}')", [ws, prod.SIC2X20, [prod.JEL2X20]]));
    const r = await db.query<{ confirmaciones: number; descartes: number }>(
      "select confirmaciones, descartes from product_alternatives where product_a = least($1::uuid, $2::uuid) and product_b = greatest($1::uuid, $2::uuid)",
      [prod.JEL2X20, prod.SIC2X20],
    );
    expect(r.rows[0]).toEqual({ confirmaciones: 2, descartes: 0 });
    const d = await db.query<{ descartes: number }>(
      "select descartes from product_alternatives where product_a = least($1::uuid, $2::uuid) and product_b = greatest($1::uuid, $2::uuid)",
      [prod.JEL2X20, prod.ABB2X20],
    );
    expect(d.rows[0].descartes).toBe(1);
  });

  it("el viewer no registra alternativas ni escribe la tabla directo", async () => {
    expect(await expectError(asUser(db, viewer, (tx) => tx.query("select register_alternatives($1, $2, '{}', '{}')", [ws, prod.JEL2X20])))).toMatch(/Sin permiso/);
    expect(
      await expectError(asUser(db, vendedor, (tx) => tx.query("insert into product_alternatives (workspace_id, product_a, product_b) values ($1, $2, $3)", [ws, prod.JEL2X20, prod.ZZZ1]))),
    ).toMatch(/permission denied/);
  });
});

describe("sesiones del cotizador", () => {
  it("vendedor crea y actualiza; una sola abierta por pedido; el viewer no las ve", async () => {
    const s = await commitAsUser(db, vendedor, (tx) =>
      tx.query<{ id: string; created_by: string }>("insert into cotizador_sessions (workspace_id, quote_request_id, propuesta) values ($1, $2, '{}') returning id, created_by", [ws, requestId]),
    );
    expect(s.rows[0].created_by).toBe(vendedor);
    await commitAsUser(db, vendedor, (tx) => tx.query("update cotizador_sessions set notas = 'x' where id = $1", [s.rows[0].id]));
    expect(
      await expectError(asUser(db, vendedor, (tx) => tx.query("insert into cotizador_sessions (workspace_id, quote_request_id) values ($1, $2)", [ws, requestId]))),
    ).toMatch(/duplicate key|unique/);
    const v = await asUser(db, viewer, (tx) => tx.query("select id from cotizador_sessions"));
    expect(v.rows).toHaveLength(0);
    expect(
      await expectError(asUser(db, viewer, (tx) => tx.query("insert into cotizador_sessions (workspace_id, quote_request_id) values ($1, $2)", [ws, requestId]))),
    ).toMatch(/row-level security/);
  });

  it("agent_runs acepta el tipo cotizador", async () => {
    await db.query("insert into agent_runs (workspace_id, kind, model) values ($1, 'cotizador', 'x')", [ws]);
  });
});
