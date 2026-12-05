import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, commitAsService, createTestDb, createUser, expectError } from "./harness";

let db: PGlite;
let ws: string, channel: string, viewer: string;

const inbound = (eventId: string, wamid: string, text: string, sentAt = new Date().toISOString()) =>
  commitAsService(db, (tx) =>
    tx.query<{ duplicate: boolean; conversation_id: string; message_id: string; new_contact: boolean; contact_id: string }>(
      "select * from ingest_whatsapp_inbound($1, $2, 'whatsapp.inbound_message.received', '{}'::jsonb, $3::jsonb)",
      [channel, eventId, JSON.stringify({ from: "+5491155550001", profile_name: "Juan", wamid, type: "text", text, sent_at: sentAt })],
    ),
  );

beforeAll(async () => {
  db = await createTestDb();
  ws = (await db.query<{ id: string }>("insert into workspaces (name, slug) values ('Demo','demo') returning id")).rows[0].id;
  channel = (await db.query<{ id: string }>("insert into whatsapp_channels (workspace_id, phone_e164) values ($1, '+5491100000000') returning id", [ws])).rows[0].id;
  viewer = await createUser(db, "viewer@test.dev");
  await db.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'viewer')", [ws, viewer]);
});

describe("mensajería", () => {
  it("ingesta crea contacto + conversación + mensaje y abre la ventana de 24h", async () => {
    const r = await inbound("evt_1", "wamid.1", "hola");
    expect(r.rows[0]).toMatchObject({ duplicate: false, new_contact: true });
    const c = await db.query<{ unread_count: number; hours: number; last_message_preview: string }>(
      "select unread_count, round(extract(epoch from window_expires_at - last_inbound_at) / 3600)::int hours, last_message_preview from conversations",
    );
    expect(c.rows[0]).toMatchObject({ unread_count: 1, hours: 24, last_message_preview: "hola" });
  });

  it("webhook repetido (mismo event id) o mismo wamid no duplica", async () => {
    expect((await inbound("evt_1", "wamid.1", "hola")).rows[0].duplicate).toBe(true);
    expect((await inbound("evt_2", "wamid.1", "hola")).rows[0].duplicate).toBe(true);
    const n = await db.query<{ n: number }>("select count(*)::int n from messages");
    expect(n.rows[0].n).toBe(1);
    const r = await inbound("evt_3", "wamid.2", "necesito presupuesto");
    expect(r.rows[0]).toMatchObject({ duplicate: false, new_contact: false });
  });

  it("echo del celular se guarda como human_phone, no abre ventana y puede pausar la IA", async () => {
    const before = await db.query<{ w: string }>("select window_expires_at::text w from conversations");
    await commitAsService(db, (tx) =>
      tx.query("select * from ingest_whatsapp_echo($1, 'evt_e1', 'whatsapp.smb.message.echoes', '{}', $2::jsonb, true)", [
        channel,
        JSON.stringify({ to: "+5491155550001", wamid: "wamid.echo1", type: "text", text: "te llamo en 5" }),
      ]),
    );
    const c = await db.query<{ w: string; ai_enabled: boolean; status: string }>("select window_expires_at::text w, ai_enabled, status from conversations");
    expect(c.rows[0]).toMatchObject({ w: before.rows[0].w, ai_enabled: false, status: "humano_activo" });
    const m = await db.query<{ source: string }>("select source from messages where wamid = 'wamid.echo1'");
    expect(m.rows[0].source).toBe("human_phone");
  });

  it("create_outbound es idempotente y encola el envío; status no retrocede; 131047 cierra la ventana", async () => {
    const conv = (await db.query<{ id: string }>("select id from conversations")).rows[0].id;
    const mk = () =>
      commitAsService(db, (tx) =>
        tx.query<{ outbound_id: string; duplicate: boolean }>(
          "select * from create_outbound($1, 'bot', 'text', '{\"type\":\"text\",\"text\":{\"body\":\"hola\"}}', 'k1', 'hola', 'text', 'bot')",
          [conv],
        ),
      );
    const a = await mk();
    const b = await mk();
    expect(b.rows[0]).toMatchObject({ outbound_id: a.rows[0].outbound_id, duplicate: true });
    const jobs = await db.query<{ n: number }>("select count(*)::int n from jobs where type = 'whatsapp.send'");
    expect(jobs.rows[0].n).toBe(1);

    const out = a.rows[0].outbound_id;
    const status = (evt: string, st: string, code: string | null = null) =>
      commitAsService(db, (tx) =>
        tx.query<{ window_closed: boolean }>("select * from apply_message_status($1, '{}', 'wamid.out1', null, $2, $3, $4, null)", [evt, out, st, code]),
      );
    await status("s1", "read");
    await status("s2", "delivered"); // llega tarde: no retrocede
    const m = await db.query<{ status: string }>("select status from messages where outbound_id = $1", [out]);
    expect(m.rows[0].status).toBe("read");

    const closed = await status("s3", "failed", "131047");
    expect(closed.rows[0].window_closed).toBe(true);
    const w = await db.query<{ open: boolean }>("select window_expires_at > now() open from conversations where id = $1", [conv]);
    expect(w.rows[0].open).toBe(false);
  });

  it("viewer lee conversaciones/mensajes pero no outbox ni secretos; nadie autenticado ejecuta la ingesta", async () => {
    const msgs = await asUser(db, viewer, (tx) => tx.query("select id from messages"));
    expect(msgs.rows.length).toBeGreaterThan(0);
    const outbox = await asUser(db, viewer, (tx) => tx.query("select id from outbound_messages"));
    expect(outbox.rows).toHaveLength(0);
    expect(await expectError(asUser(db, viewer, (tx) => tx.query("select webhook_secret_sealed from whatsapp_channels")))).toMatch(/permission denied/);
    // El nombre corto del número sí se lee (lo muestra el inbox), pero no se escribe directo.
    const ch = await asUser(db, viewer, (tx) => tx.query("select phone_e164, alias from whatsapp_channels"));
    expect(ch.rows).toHaveLength(1);
    expect(await expectError(asUser(db, viewer, (tx) => tx.query("update whatsapp_channels set alias = 'x'")))).toMatch(/permission denied/);
    expect(
      await expectError(asUser(db, viewer, (tx) => tx.query("select * from ingest_whatsapp_inbound($1, 'x', 'x', '{}', '{}')", [channel]))),
    ).toMatch(/permission denied/);
  });

  it("inbound de texto (sin media) no deja el buffer esperando: JSON null se guarda como NULL", async () => {
    const r = await commitAsService(db, (tx) =>
      tx.query<{ message_id: string; conversation_id: string }>(
        "select * from ingest_whatsapp_inbound($1, 'evt_null_media', 'whatsapp.inbound_message.received', '{}'::jsonb, $2::jsonb)",
        [channel, JSON.stringify({ from: "+5491155550009", wamid: "wamid.nullmedia", type: "text", text: "hola", media: null, interactive: null })],
      ),
    );
    const { message_id, conversation_id } = r.rows[0];
    const m = await db.query<{ media_is_sql_null: boolean }>("select media is null media_is_sql_null from messages where id = $1", [message_id]);
    expect(m.rows[0].media_is_sql_null).toBe(true);
    await commitAsService(db, (tx) => tx.query("select * from bump_buffer($1, $2)", [conversation_id, message_id]));
    await db.query("update conversation_buffers set process_after = now() - interval '1 second' where conversation_id = $1", [conversation_id]);
    const claimed = await commitAsService(db, (tx) => tx.query<{ conversation_id: string }>("select * from claim_due_buffers(10)"));
    expect(claimed.rows.map((x) => x.conversation_id)).toContain(conversation_id);
  });
});

