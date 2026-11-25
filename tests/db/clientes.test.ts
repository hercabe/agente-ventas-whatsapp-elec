import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asService, asUser, createTestDb, createUser, expectError } from "./harness";

let db: PGlite;
let ws: string, otherWs: string;
let admin: string, vendedor: string, viewer: string, outsider: string;
let channel: string;

const q = async <T,>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;

async function contact(phone: string, extra: Record<string, unknown> = {}, workspace = ws): Promise<string> {
  const cols = ["workspace_id", "phone_e164", ...Object.keys(extra)];
  const vals = [workspace, phone, ...Object.values(extra)];
  const ph = vals.map((_, i) => `$${i + 1}`).join(", ");
  return (await q<{ id: string }>(`insert into contacts (${cols.join(", ")}) values (${ph}) returning id`, vals))[0].id;
}

async function request(contactId: string, estado = "pendiente_cotizar", recibido = "now()"): Promise<string> {
  return (await q<{ id: string }>(
    `insert into quote_requests (workspace_id, contact_id, estado, recibido_at) values ($1, $2, $3, ${recibido}) returning id`,
    [ws, contactId, estado],
  ))[0].id;
}

let numero = 1;
async function quote(requestId: string, contactId: string, estado: string, enviado: string | null = null): Promise<string> {
  return (await q<{ id: string }>(
    `insert into quotes (workspace_id, quote_request_id, contact_id, numero, iva_modo, iva_pct, estado, total, enviado_at)
     values ($1, $2, $3, $4, 'mas_iva', 21, $5, 1000, ${enviado ?? "null"}) returning id`,
    [ws, requestId, contactId, numero++, estado],
  ))[0].id;
}

async function conversation(contactId: string, lastInbound: string, lastMessage = lastInbound) {
  await q(
    `insert into conversations (workspace_id, contact_id, channel_id, last_inbound_at, last_message_at) values ($1, $2, $3, ${lastInbound}, ${lastMessage})`,
    [ws, contactId, channel],
  );
}

/** Update sin triggers (set_updated_at pisaría los updated_at que fijamos a mano). */
async function backdate(sql: string, params: unknown[]) {
  await db.exec("set session_replication_role = replica");
  try {
    await q(sql, params);
  } finally {
    await db.exec("set session_replication_role = default");
  }
}

const estadoDe = async (id: string) =>
  (await q<{ estado: string; estado_auto: string; estado_es_manual: boolean }>("select estado, estado_auto, estado_es_manual from client_overview where id = $1", [id]))[0];

beforeAll(async () => {
  db = await createTestDb();
  ws = (await q<{ id: string }>("insert into workspaces (name, slug) values ('Demo','demo') returning id"))[0].id;
  otherWs = (await q<{ id: string }>("insert into workspaces (name, slug) values ('Otro','otro') returning id"))[0].id;
  admin = await createUser(db, "admin@test.dev");
  vendedor = await createUser(db, "vendedor@test.dev");
  viewer = await createUser(db, "viewer@test.dev");
  outsider = await createUser(db, "outsider@test.dev");
  await q("insert into workspace_members (workspace_id, user_id, role) values ($1,$2,'admin'),($1,$3,'vendedor'),($1,$4,'viewer'),($5,$6,'admin')", [
    ws, admin, vendedor, viewer, otherWs, outsider,
  ]);
  channel = (await q<{ id: string }>("insert into whatsapp_channels (workspace_id, phone_e164) values ($1, '+5491100000000') returning id", [ws]))[0].id;
});

describe("HubSpot eliminado", () => {
  it("no quedan tabla ni columnas de HubSpot", async () => {
    expect(await q("select 1 from information_schema.tables where table_name = 'hubspot_mappings'")).toHaveLength(0);
    expect(await q("select 1 from information_schema.columns where column_name like 'hubspot%'")).toHaveLength(0);
  });
});

describe("client_overview: estado automático", () => {
  it("calificando → sin_pedido según onboarding", async () => {
    const a = await contact("+5491100000001");
    const b = await contact("+5491100000002", { onboarding_step: "complete", nombre: "Bea" });
    expect((await estadoDe(a)).estado).toBe("calificando");
    expect((await estadoDe(b)).estado).toBe("sin_pedido");
  });

  it("pedido → pendiente_cotizar / cotizando / para_aprobar", async () => {
    const c1 = await contact("+5491100000003", { onboarding_step: "complete" });
    await request(c1);
    expect((await estadoDe(c1)).estado).toBe("pendiente_cotizar");

    const c2 = await contact("+5491100000004", { onboarding_step: "complete" });
    await request(c2, "en_cotizacion");
    expect((await estadoDe(c2)).estado).toBe("cotizando");

    const c3 = await contact("+5491100000005", { onboarding_step: "complete" });
    await quote(await request(c3, "cotizado"), c3, "listo_para_aprobar");
    expect((await estadoDe(c3)).estado).toBe("para_aprobar");
  });

  it("enviado → esperando_respuesta, y cliente_respondio si escribe después", async () => {
    const c = await contact("+5491100000006", { onboarding_step: "complete" });
    await conversation(c, "now() - interval '2 days'");
    await quote(await request(c, "cotizado", "now() - interval '3 days'"), c, "enviado", "now() - interval '1 day'");
    expect((await estadoDe(c)).estado).toBe("esperando_respuesta");
    await q("update conversations set last_inbound_at = now(), last_message_at = now() where contact_id = $1", [c]);
    expect((await estadoDe(c)).estado).toBe("cliente_respondio");
  });

  it("etapas comerciales del presupuesto se reflejan tal cual", async () => {
    for (const estado of ["en_negociacion", "aceptado", "ganado", "perdido"]) {
      const c = await contact(`+54911200000${numero}`, { onboarding_step: "complete" });
      await quote(await request(c, "cotizado"), c, estado, "now()");
      expect((await estadoDe(c)).estado).toBe(estado);
    }
  });

  it("presupuesto descartado no cuenta como pedido activo", async () => {
    const c = await contact("+5491100000007", { onboarding_step: "complete" });
    await quote(await request(c, "cotizado"), c, "descartado");
    expect((await estadoDe(c)).estado).toBe("sin_pedido");
  });

  it("toma el pedido más reciente", async () => {
    const c = await contact("+5491100000008", { onboarding_step: "complete" });
    await quote(await request(c, "cotizado", "now() - interval '10 days'"), c, "ganado", "now() - interval '9 days'");
    await request(c, "pendiente_cotizar");
    expect((await estadoDe(c)).estado).toBe("pendiente_cotizar");
  });

  it("sin_actividad tras N días (configurable) esperando al cliente", async () => {
    const c = await contact("+5491100000009", { onboarding_step: "complete" });
    await q("update contacts set created_at = now() - interval '40 days' where id = $1", [c]);
    await conversation(c, "now() - interval '30 days'");
    await backdate("update quote_requests set updated_at = now() - interval '30 days' where contact_id = $1", [c]);
    const r = await request(c, "cotizado", "now() - interval '31 days'");
    await quote(r, c, "enviado", "now() - interval '20 days'");
    await backdate("update quotes set updated_at = now() - interval '20 days' where quote_request_id = $1", [r]);
    await backdate("update quote_requests set updated_at = now() - interval '31 days' where id = $1", [r]);
    expect((await estadoDe(c)).estado).toBe("sin_actividad");

    await q("insert into client_settings (workspace_id, dias_inactividad) values ($1, 25)", [ws]);
    expect((await estadoDe(c)).estado).toBe("esperando_respuesta");
    await q("delete from client_settings where workspace_id = $1", [ws]);
  });

  it("no marca sin_actividad lo que está del lado del negocio", async () => {
    const c = await contact("+5491100000010", { onboarding_step: "complete" });
    const r = await request(c, "pendiente_cotizar", "now() - interval '60 days'");
    await backdate("update quote_requests set updated_at = now() - interval '60 days' where id = $1", [r]);
    await q("update contacts set created_at = now() - interval '60 days' where id = $1", [c]);
    expect((await estadoDe(c)).estado).toBe("pendiente_cotizar");
  });
});

describe("client_overview: override manual", () => {
  it("vale hasta el próximo evento (mensaje del cliente)", async () => {
    const c = await contact("+5491100000011", { onboarding_step: "complete" });
    await conversation(c, "now() - interval '1 hour'");
    await quote(await request(c, "cotizado", "now() - interval '2 days'"), c, "enviado", "now() - interval '2 hours'");
    await backdate("update quote_requests set updated_at = now() - interval '2 days' where contact_id = $1", [c]);
    await backdate("update quotes set updated_at = now() - interval '2 hours' where contact_id = $1", [c]);
    await q("update contacts set estado_manual = 'en_negociacion', estado_manual_at = now() where id = $1", [c]);
    expect(await estadoDe(c)).toMatchObject({ estado: "en_negociacion", estado_auto: "cliente_respondio", estado_es_manual: true });

    await q("update conversations set last_inbound_at = now() + interval '1 minute' where contact_id = $1", [c]);
    expect(await estadoDe(c)).toMatchObject({ estado: "cliente_respondio", estado_es_manual: false });
  });

  it("rechaza estados inválidos", async () => {
    const c = await contact("+5491100000012");
    expect(await expectError(q("update contacts set estado_manual = 'cualquiera' where id = $1", [c]))).toMatch(/check/);
  });
});

describe("RLS y grants", () => {
  it("miembros ven los clientes de su workspace; otros no", async () => {
    await contact("+5491100000099", {}, otherWs);
    const mine = await asUser(db, viewer, (tx) => tx.query<{ workspace_id: string }>("select workspace_id from client_overview"));
    expect(mine.rows.length).toBeGreaterThan(0);
    expect(mine.rows.every((r) => r.workspace_id === ws)).toBe(true);
    const theirs = await asUser(db, outsider, (tx) => tx.query<{ workspace_id: string }>("select workspace_id from client_overview"));
    expect(theirs.rows.every((r) => r.workspace_id === otherWs)).toBe(true);
    expect(theirs.rows).toHaveLength(1);
  });

  it("anon no lee la vista", async () => {
    expect(await expectError(asUser(db, null, (tx) => tx.query("select * from client_overview")))).toMatch(/permission denied/);
  });

  it("service_role lee la vista", async () => {
    const r = await asService(db, (tx) => tx.query("select count(*) from client_overview"));
    expect(r.rows).toHaveLength(1);
  });

  it("vendedor edita seguimiento; viewer no", async () => {
    const c = await contact("+5491100000013");
    const ok = await asUser(db, vendedor, (tx) =>
      tx.query("update contacts set proximo_seguimiento = current_date, seguimiento_nota = 'llamar' where id = $1 returning id", [c]),
    );
    expect(ok.rows).toHaveLength(1);
    const no = await asUser(db, viewer, (tx) => tx.query("update contacts set seguimiento_nota = 'x' where id = $1 returning id", [c]));
    expect(no.rows).toHaveLength(0);
  });

  it("client_settings: solo admin escribe", async () => {
    const ok = await asUser(db, admin, (tx) => tx.query("insert into client_settings (workspace_id, dias_inactividad) values ($1, 20) returning workspace_id", [ws]));
    expect(ok.rows).toHaveLength(1);
    expect(
      await expectError(asUser(db, vendedor, (tx) => tx.query("insert into client_settings (workspace_id, dias_inactividad) values ($1, 20)", [ws]))),
    ).toMatch(/row-level security/);
  });
});
