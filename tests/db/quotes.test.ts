import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { calcularPresupuesto } from "../../src/lib/pricing";
import { normalizeCustomerText } from "../../src/lib/text/normalize";
import {
  asService,
  asUser,
  commitAsService,
  commitAsUser,
  createTestDb,
  createUser,
  expectError,
} from "./harness";

let db: PGlite;
let ws: string;
let admin: string, vendedor: string, viewer: string;
let contactId: string, requestId: string, lista7: string;
const prod: Record<string, string> = {};

async function draftItems(lines: { codigo: string; cantidad: number; renglon: string; propuesto?: string }[], markupPct: number) {
  const costs = await db.query<{ codigo: string; id: string; costo: string }>(
    "select p.codigo, p.id, c.costo from products p join product_costs c on c.product_id = p.id where p.workspace_id = $1",
    [ws],
  );
  const byCode = new Map(costs.rows.map((r) => [r.codigo, r]));
  const priced = calcularPresupuesto({
    markupPct,
    ivaModo: "mas_iva",
    ivaPct: 21,
    items: lines.map((l) => ({ costo: Number(byCode.get(l.codigo)!.costo), cantidad: l.cantidad })),
  });
  const items = lines.map((l, i) => ({
    renglon_cliente: l.renglon,
    texto_normalizado: normalizeCustomerText(l.renglon),
    product_id: byCode.get(l.codigo)!.id,
    propuesto_product_id: l.propuesto ? byCode.get(l.propuesto)!.id : undefined,
    cantidad: l.cantidad,
    precio_unitario: priced.lineas[i].precioUnitario,
    subtotal: priced.lineas[i].subtotal,
    confianza: "media",
    origen: "busqueda",
  }));
  return { items, totales: { neto: priced.neto, iva: priced.iva, total: priced.total } };
}

const saveDraft = (userId: string, items: unknown, totales: unknown) =>
  commitAsUser(db, userId, (tx) =>
    tx.query<{ quote_id: string; numero: number; revision: number }>(
      "select * from save_quote_draft($1, $2::jsonb, $3, 'mas_iva', $4::jsonb, 7, 'Retira en local', null)",
      [requestId, JSON.stringify(items), lista7, JSON.stringify(totales)],
    ),
  );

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
  await db.query("select * from import_products($1, $2::jsonb)", [
    ws,
    JSON.stringify([
      { codigo: "C25", descripcion: "Cable unipolar 2,5 mm² celeste", unidad: "metro", stock: 300, costo: 100 },
      { codigo: "TM20", descripcion: "Termomagnética bipolar 20 A", stock: 5, costo: 5000 },
      { codigo: "TM20B", descripcion: "Termomagnética bipolar 20 A marca B", stock: 2, costo: 4000 },
    ]),
  ]);
  for (const r of (await db.query<{ codigo: string; id: string }>("select codigo, id from products")).rows) prod[r.codigo] = r.id;
  lista7 = (await db.query<{ id: string }>("select id from price_lists where workspace_id = $1 and orden = 7", [ws])).rows[0].id;
  contactId = (await db.query<{ id: string }>(
    "insert into contacts (workspace_id, phone_e164, nombre, tipo_cliente) values ($1, '+5491100000000', 'Juan', 'electricista') returning id",
    [ws],
  )).rows[0].id;
  requestId = (await db.query<{ id: string }>(
    `insert into quote_requests (workspace_id, contact_id, renglones, origen)
     values ($1, $2, '[{"id":"r1","texto_cliente":"10 m cable 2,5 celeste","cantidad":10,"unidad":"m"},{"id":"r2","texto_cliente":"térmica 2x20","cantidad":1}]', 'seed')
     returning id`,
    [ws, contactId],
  )).rows[0].id;
});

describe("mesa de cotización → aprobación → aprendizaje", () => {
  it("el viewer no puede tomar ni cotizar un pedido", async () => {
    const msg = await expectError(asUser(db, viewer, (tx) => tx.query("select take_quote_request($1)", [requestId])));
    expect(msg).toMatch(/Sin permiso/);
  });

  it("el vendedor toma el pedido y guarda el borrador (listo_para_aprobar)", async () => {
    const taken = await commitAsUser(db, vendedor, (tx) =>
      tx.query<{ take_quote_request: string }>("select take_quote_request($1)", [requestId]),
    );
    expect(taken.rows[0].take_quote_request).toBe("en_cotizacion");

    const { items, totales } = await draftItems(
      [
        { codigo: "C25", cantidad: 10, renglon: "10 m cable 2,5 celeste" },
        { codigo: "TM20", cantidad: 1, renglon: "térmica 2x20" },
      ],
      30,
    );
    const r = await saveDraft(vendedor, items, totales);
    expect(r.rows[0]).toMatchObject({ numero: 1, revision: 1 });

    const q = await db.query<{ estado: string; creado_por: string; total: string; price_list_name: string }>(
      "select estado, creado_por, total, price_list_name from quotes where id = $1",
      [r.rows[0].quote_id],
    );
    expect(q.rows[0]).toMatchObject({ estado: "listo_para_aprobar", creado_por: vendedor, price_list_name: "Lista 7" });
    expect(Number(q.rows[0].total)).toBe(totales.total); // (10×130 + 6500) × 1,21 = 9438
    const req = await db.query<{ estado: string }>("select estado from quote_requests where id = $1", [requestId]);
    expect(req.rows[0].estado).toBe("cotizado");
  });

  it("costos y márgenes: el vendedor los ve, el viewer no", async () => {
    const v = await asUser(db, vendedor, (tx) =>
      tx.query<{ margen_pct: string; costo_total: string }>("select margen_pct, costo_total from quote_revision_internals"),
    );
    expect(Number(v.rows[0].costo_total)).toBe(6000);
    expect(Number(v.rows[0].margen_pct)).toBe(23.08);
    const hidden = await asUser(db, viewer, (tx) => tx.query("select * from quote_revision_internals"));
    expect(hidden.rows).toHaveLength(0);
    const items = await asUser(db, viewer, (tx) => tx.query("select * from quote_item_internals"));
    expect(items.rows).toHaveLength(0);
  });

  it("totales inconsistentes se rechazan", async () => {
    const { items } = await draftItems([{ codigo: "C25", cantidad: 10, renglon: "cable" }], 30);
    const msg = await expectError(
      asUser(db, vendedor, (tx) =>
        tx.query("select * from save_quote_draft($1, $2::jsonb, $3, 'mas_iva', $4::jsonb)", [
          requestId,
          JSON.stringify(items),
          lista7,
          JSON.stringify({ neto: 1, iva: 0.21, total: 1.21 }),
        ]),
      ),
    );
    expect(msg).toMatch(/no coincide/);
  });

  it("NADIE con JWT puede aprobar: ni update directo ni approve_quote", async () => {
    const upd = await expectError(
      asUser(db, admin, (tx) => tx.query("update quotes set estado = 'aprobado'")),
    );
    expect(upd).toMatch(/permission denied/);
    const rpc = await expectError(
      asUser(db, admin, (tx) =>
        tx.query("select approve_quote(id, 1, $1, '{\"lineas\":[]}') from quotes", [admin]),
      ),
    );
    expect(rpc).toMatch(/permission denied/);
    const learn = await expectError(asUser(db, vendedor, (tx) => tx.query("select apply_learning(id, $1) from quotes", [vendedor])));
    expect(learn).toMatch(/permission denied/);
  });

  it("aprobación (service_role) congela snapshot y es idempotente; el aprendizaje crea equivalencias", async () => {
    const qid = (await db.query<{ id: string }>("select id from quotes")).rows[0].id;
    const snap = JSON.stringify({ numero: 1, revision: 1, lineas: [{ descripcion: "x" }], total: 9438 });
    await commitAsService(db, (tx) => tx.query("select approve_quote($1, 1, $2, $3::jsonb)", [qid, admin, snap]));
    await commitAsService(db, (tx) => tx.query("select approve_quote($1, 1, $2, $3::jsonb)", [qid, admin, snap])); // idempotente
    const q = await db.query<{ estado: string; aprobado_por: string }>("select estado, aprobado_por from quotes where id = $1", [qid]);
    expect(q.rows[0]).toMatchObject({ estado: "aprobado", aprobado_por: admin });

    const n1 = await commitAsService(db, (tx) => tx.query<{ apply_learning: number }>("select apply_learning($1, $2)", [qid, admin]));
    expect(n1.rows[0].apply_learning).toBe(2);
    const n2 = await commitAsService(db, (tx) => tx.query<{ apply_learning: number }>("select apply_learning($1, $2)", [qid, admin]));
    expect(n2.rows[0].apply_learning).toBe(0); // idempotente

    const eq = await asUser(db, viewer, (tx) =>
      tx.query<{ codigo: string; confirmaciones: number }>("select codigo, confirmaciones from search_equivalences($1, $2)", [
        ws,
        "cable 2.5 celeste",
      ]),
    );
    expect(eq.rows[0]).toMatchObject({ codigo: "C25", confirmaciones: 1 });
  });

  it("aprobado pendiente de envío no admite nueva revisión", async () => {
    const { items, totales } = await draftItems([{ codigo: "C25", cantidad: 5, renglon: "cable" }], 30);
    const msg = await expectError(
      asUser(db, vendedor, (tx) =>
        tx.query("select * from save_quote_draft($1, $2::jsonb, $3, 'mas_iva', $4::jsonb)", [
          requestId, JSON.stringify(items), lista7, JSON.stringify(totales),
        ]),
      ),
    );
    expect(msg).toMatch(/aprobado y pendiente de envío/);
  });

  it("re-cotización tras pedir cambios: nueva revisión con diff y corrección aprendida", async () => {
    const qid = (await db.query<{ id: string }>("select id from quotes")).rows[0].id;
    // Simula envío y luego pedido de cambios desde el dashboard.
    await db.query("update quotes set estado = 'enviado', enviado_at = now(), enviado_revision = 1 where id = $1", [qid]);
    await commitAsService(db, (tx) =>
      tx.query("select request_quote_changes($1, 'térmica marca B', $2)", [qid, admin]),
    );
    const req = await db.query<{ estado: string; indicaciones_cambio: string }>(
      "select estado, indicaciones_cambio from quote_requests where id = $1",
      [requestId],
    );
    expect(req.rows[0]).toMatchObject({ estado: "pendiente_cotizar", indicaciones_cambio: "térmica marca B" });

    // Claude propuso TM20 pero el humano corrigió a TM20B.
    const { items, totales } = await draftItems(
      [
        { codigo: "C25", cantidad: 10, renglon: "10 m cable 2,5 celeste" },
        { codigo: "TM20B", cantidad: 1, renglon: "térmica 2x20", propuesto: "TM20" },
      ],
      30,
    );
    const r = await saveDraft(vendedor, items, totales);
    expect(r.rows[0]).toMatchObject({ numero: 1, revision: 2 });

    const rev = await db.query<{ diff: { agregadas: unknown[]; quitadas: unknown[]; total_anterior: number }; indicaciones_aplicadas: string }>(
      "select diff, indicaciones_aplicadas from quote_revisions where quote_id = $1 and revision = 2",
      [qid],
    );
    expect(rev.rows[0].diff.agregadas).toHaveLength(1);
    expect(rev.rows[0].diff.quitadas).toHaveLength(1);
    expect(Number(rev.rows[0].diff.total_anterior)).toBe(9438); // (1300 + 6500) × 1,21
    expect(rev.rows[0].indicaciones_aplicadas).toBe("térmica marca B");

    await commitAsService(db, (tx) =>
      tx.query("select approve_quote($1, 2, $2, $3::jsonb)", [qid, admin, JSON.stringify({ lineas: [] })]),
    );
    await commitAsService(db, (tx) => tx.query("select apply_learning($1, $2)", [qid, admin]));
    const corr = await db.query<{ n: number }>("select count(*)::int n from equivalence_corrections");
    expect(corr.rows[0].n).toBe(1);
    const tm = await db.query<{ confirmaciones: number; correcciones: number }>(
      "select confirmaciones, correcciones from product_equivalences where product_id = $1",
      [prod.TM20],
    );
    expect(tm.rows[0]).toMatchObject({ confirmaciones: 1, correcciones: 1 });
  });

  it("register_equivalence / propose_rule / request_clarification / log_tool_call respetan roles", async () => {
    const eq = await asUser(db, vendedor, (tx) =>
      tx.query("select register_equivalence($1, 'disyuntor 40', $2)", [ws, prod.TM20]),
    );
    expect(eq.rows).toHaveLength(1);
    expect(await expectError(asUser(db, viewer, (tx) => tx.query("select propose_rule($1, 'x')", [ws])))).toMatch(/Sin permiso/);
    const rule = await asUser(db, vendedor, (tx) =>
      tx.query("select propose_rule($1, 'En térmicas usar marca B por defecto')", [ws]),
    );
    expect(rule.rows).toHaveLength(1);
    const cl = await asUser(db, vendedor, (tx) => tx.query("select request_clarification($1, '¿El cable es por metro o rollo?')", [requestId]));
    expect(cl.rows).toHaveLength(1);
    await asUser(db, viewer, (tx) => tx.query("select log_tool_call($1, 'mcp', 'buscar_productos', '{}', 'ok', true, 12)", [ws]));
    const logs = await asService(db, (tx) => tx.query("select * from tool_call_logs"));
    expect(logs.rows).toHaveLength(0); // rollback de asUser
  });
});
