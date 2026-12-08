import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, commitAsUser, createTestDb, createUser, expectError } from "./harness";

let db: PGlite;
let ws: string, otherWs: string, admin: string, vendedor: string, viewer: string;
const prod: Record<string, string> = {};

beforeAll(async () => {
  db = await createTestDb();
  ws = (await db.query<{ id: string }>("insert into workspaces (name, slug) values ('Demo','demo') returning id")).rows[0].id;
  otherWs = (await db.query<{ id: string }>("insert into workspaces (name, slug) values ('Otro','otro') returning id")).rows[0].id;
  admin = await createUser(db, "admin@test.dev");
  vendedor = await createUser(db, "vendedor@test.dev");
  viewer = await createUser(db, "viewer@test.dev");
  await db.query(
    "insert into workspace_members (workspace_id, user_id, role) values ($1,$2,'admin'),($1,$3,'vendedor'),($1,$4,'viewer')",
    [ws, admin, vendedor, viewer],
  );
  await db.query("select * from import_products($1, $2::jsonb)", [
    ws,
    JSON.stringify([
      { codigo: "LAMP1", descripcion: "Lámpara LED 9W", stock: 10, costo: 1000 },
      { codigo: "PORT1", descripcion: "Portalámpara E27", stock: 10, costo: 300 },
      { codigo: "BAST1", descripcion: "Bastidor 3 módulos", stock: 10, costo: 200 },
      { codigo: "TAPA1", descripcion: "Tapa 3 módulos", stock: 10, costo: 250 },
    ]),
  ]);
  await db.query("select * from import_products($1, $2::jsonb)", [otherWs, JSON.stringify([{ codigo: "AJENO", descripcion: "De otro negocio", stock: 1, costo: 1 }])]);
  for (const r of (await db.query<{ codigo: string; id: string }>("select codigo, id from products")).rows) prod[r.codigo] = r.id;
});

const SAVE_KIT = "select save_kit($1, $2, $3, $4, $5, true, $6::jsonb) as id";

describe("save_kit", () => {
  it("el admin crea un kit con palabras clave normalizadas y sus ítems", async () => {
    const r = await commitAsUser(db, admin, (tx) =>
      tx.query<{ id: string }>(SAVE_KIT, [ws, null, "Lámpara + portalámpara", "  LÁMPARAS ", null, JSON.stringify([{ product_id: prod.PORT1, cantidad: 1 }])]),
    );
    const kit = (await db.query<{ disparador_texto: string; origen: string }>("select disparador_texto, origen from product_kits where id = $1", [r.rows[0].id])).rows[0];
    expect(kit).toEqual({ disparador_texto: "lamparas", origen: "manual" });
    const items = await db.query("select product_id, cantidad from product_kit_items where kit_id = $1", [r.rows[0].id]);
    expect(items.rows).toEqual([{ product_id: prod.PORT1, cantidad: "1.000" }]);
  });

  it("editar reemplaza los ítems", async () => {
    const id = (await db.query<{ id: string }>("select id from product_kits where nombre = 'Lámpara + portalámpara'")).rows[0].id;
    await commitAsUser(db, admin, (tx) =>
      tx.query(SAVE_KIT, [ws, id, "Lámpara completa", "lampara", prod.LAMP1, JSON.stringify([{ product_id: prod.PORT1, cantidad: 2 }, { product_id: prod.BAST1, cantidad: 1 }])]),
    );
    const items = await db.query<{ product_id: string }>("select product_id from product_kit_items where kit_id = $1 order by orden", [id]);
    expect(items.rows.map((x) => x.product_id)).toEqual([prod.PORT1, prod.BAST1]);
  });

  it("valida permisos, disparador, ítems y productos ajenos", async () => {
    const items = JSON.stringify([{ product_id: prod.PORT1, cantidad: 1 }]);
    expect(await expectError(asUser(db, vendedor, (tx) => tx.query(SAVE_KIT, [ws, null, "K", "lampara", null, items])))).toMatch(/Sin permiso/);
    expect(await expectError(asUser(db, admin, (tx) => tx.query(SAVE_KIT, [ws, null, "K", " ", null, items])))).toMatch(/disparador/);
    expect(await expectError(asUser(db, admin, (tx) => tx.query(SAVE_KIT, [ws, null, "K", "x", null, "[]"])))).toMatch(/al menos un producto/);
    expect(
      await expectError(asUser(db, admin, (tx) => tx.query(SAVE_KIT, [ws, null, "K", "x", null, JSON.stringify([{ product_id: prod.AJENO, cantidad: 1 }])]))),
    ).toMatch(/inexistente/);
    expect(
      await expectError(asUser(db, admin, (tx) => tx.query(SAVE_KIT, [ws, null, "K", null, prod.PORT1, items]))),
    ).toMatch(/sí mismo/);
  });

  it("RLS: todos los miembros leen, solo el admin escribe directo", async () => {
    const n = await asUser(db, viewer, (tx) => tx.query("select id from product_kits"));
    expect(n.rows.length).toBe(1);
    const upd = await asUser(db, vendedor, (tx) => tx.query("update product_kits set nombre = 'x' returning id"));
    expect(upd.rows.length).toBe(0);
    const del = await asUser(db, admin, (tx) => tx.query("delete from product_kits returning id"));
    expect(del.rows.length).toBe(1);
  });
});

describe("learn_kit_item (aprendizaje desde el cotizador)", () => {
  it("un adicional a mano crea el kit aprendido del producto base y después acumula usos", async () => {
    const k1 = await commitAsUser(db, vendedor, (tx) => tx.query<{ id: string }>("select learn_kit_item($1, $2, $3, 1) as id", [ws, prod.BAST1, prod.TAPA1]));
    const k2 = await commitAsUser(db, vendedor, (tx) => tx.query<{ id: string }>("select learn_kit_item($1, $2, $3, 1) as id", [ws, prod.BAST1, prod.TAPA1]));
    expect(k2.rows[0].id).toBe(k1.rows[0].id);
    const kit = (await db.query<{ nombre: string; origen: string; usos: number; disparador_product_id: string }>("select nombre, origen, usos, disparador_product_id from product_kits where id = $1", [k1.rows[0].id])).rows[0];
    expect(kit).toEqual({ nombre: "Bastidor 3 módulos", origen: "aprendido", usos: 2, disparador_product_id: prod.BAST1 });
    const items = await db.query("select product_id from product_kit_items where kit_id = $1", [k1.rows[0].id]);
    expect(items.rows).toEqual([{ product_id: prod.TAPA1 }]);
  });

  it("con kit_id (sugerencia tildada) solo suma un uso", async () => {
    const kit = (await db.query<{ id: string }>("select id from product_kits where disparador_product_id = $1", [prod.BAST1])).rows[0].id;
    await commitAsUser(db, vendedor, (tx) => tx.query("select learn_kit_item($1, $2, $3, 1, $4)", [ws, prod.BAST1, prod.TAPA1, kit]));
    expect((await db.query<{ usos: number }>("select usos from product_kits where id = $1", [kit])).rows[0].usos).toBe(3);
  });

  it("el viewer no aprende y no se aceptan productos de otro negocio", async () => {
    expect(await expectError(asUser(db, viewer, (tx) => tx.query("select learn_kit_item($1, $2, $3, 1)", [ws, prod.BAST1, prod.TAPA1])))).toMatch(/Sin permiso/);
    expect(await expectError(asUser(db, vendedor, (tx) => tx.query("select learn_kit_item($1, $2, $3, 1)", [ws, prod.BAST1, prod.AJENO])))).toMatch(/inexistente/);
  });
});
