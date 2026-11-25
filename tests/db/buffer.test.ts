import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, commitAsService, createTestDb, createUser } from "./harness";

let db: PGlite;
let ws: string, conv: string, admin: string, viewer: string;

const svc = <T,>(sql: string, params: unknown[] = []) => commitAsService(db, (tx) => tx.query<T>(sql, params));
const msg = async (text: string, media?: object) =>
  (await db.query<{ id: string }>(
    "insert into messages (workspace_id, conversation_id, direction, source, type, text, media) values ($1, $2, 'in', 'customer', $3, $4, $5) returning id",
    [ws, conv, media ? "image" : "text", text, media ? JSON.stringify(media) : null],
  )).rows[0].id;
const due = () => db.query("update conversation_buffers set process_after = now() - interval '1 second'");

beforeAll(async () => {
  db = await createTestDb();
  ws = (await db.query<{ id: string }>("insert into workspaces (name, slug) values ('Demo','demo') returning id")).rows[0].id;
  const ch = (await db.query<{ id: string }>("insert into whatsapp_channels (workspace_id, phone_e164) values ($1, '+5491100000000') returning id", [ws])).rows[0].id;
  const contact = (await db.query<{ id: string }>("insert into contacts (workspace_id, phone_e164) values ($1, '+5491155550001') returning id", [ws])).rows[0].id;
  conv = (await db.query<{ id: string }>("insert into conversations (workspace_id, contact_id, channel_id) values ($1, $2, $3) returning id", [ws, contact, ch])).rows[0].id;
  admin = await createUser(db, "admin@test.dev");
  viewer = await createUser(db, "viewer@test.dev");
  await db.query("insert into workspace_members (workspace_id, user_id, role) values ($1,$2,'admin'),($1,$3,'viewer')", [ws, admin, viewer]);
});

describe("workspace: defaults del agente", () => {
  it("crea settings, business_info y los 4 prompts", async () => {
    const p = await db.query<{ n: number }>("select count(*)::int n from prompts where workspace_id = $1", [ws]);
    expect(p.rows[0].n).toBe(4);
    const s = await db.query<{ buffer_delay_ms: number }>("select buffer_delay_ms from agent_settings where workspace_id = $1", [ws]);
    expect(s.rows[0].buffer_delay_ms).toBe(20000);
  });

  it("prompts: solo admin escribe; publicar por RPC deja una sola publicada", async () => {
    const pid = (await db.query<{ id: string }>("select id from prompts where workspace_id = $1 and key = 'global'", [ws])).rows[0].id;
    const ins = (v: number) =>
      commitAsService(db, (tx) =>
        tx.query<{ id: string }>("insert into prompt_versions (workspace_id, prompt_id, version, content) values ($1, $2, $3, 'x') returning id", [ws, pid, v]),
      );
    const v1 = (await ins(1)).rows[0].id;
    const v2 = (await ins(2)).rows[0].id;
    const pub = (id: string) => commitAsUserSafe(id);
    await pub(v1);
    await pub(v2);
    const r = await db.query<{ version: number; status: string }>("select version, status from prompt_versions where prompt_id = $1 order by version", [pid]);
    expect(r.rows).toEqual([{ version: 1, status: "archived" }, { version: 2, status: "published" }]);
    const viewerWrite = await asUser(db, viewer, (tx) => tx.query("update business_info set data = '{}' returning workspace_id"));
    expect(viewerWrite.rows).toHaveLength(0);
  });
});

async function commitAsUserSafe(versionId: string) {
  const { commitAsUser } = await import("./harness");
  await commitAsUser(db, admin, (tx) => tx.query("select publish_prompt_version($1)", [versionId]));
}

describe("buffer con debounce", () => {
  it("cada mensaje incrementa la versión y reinicia el delay", async () => {
    const m1 = await msg("hola");
    const a = await svc<{ version: number }>("select * from bump_buffer($1, $2)", [conv, m1]);
    const m2 = await msg("necesito presupuesto");
    const b = await svc<{ version: number }>("select * from bump_buffer($1, $2)", [conv, m2]);
    expect([a.rows[0].version, b.rows[0].version]).toEqual([1, 2]);
    // todavía no vence
    expect((await svc("select * from claim_due_buffers()")).rows).toHaveLength(0);
  });

  it("al vencer se toma el lote completo; mensajes durante el proceso no se pierden", async () => {
    await due();
    const claimed = await svc<{ version: number; message_ids: string[] }>("select * from claim_due_buffers()");
    expect(claimed.rows).toHaveLength(1);
    expect(claimed.rows[0].message_ids).toHaveLength(2);

    // llega otro mensaje mientras procesamos
    const m3 = await msg("ah y 3 térmicas de 20");
    await svc("select * from bump_buffer($1, $2)", [conv, m3]);
    const st = await svc<{ complete_buffer: string }>("select complete_buffer($1, $2, $3::uuid[])", [conv, claimed.rows[0].version, claimed.rows[0].message_ids]);
    expect(st.rows[0].complete_buffer).toBe("pending");
    const b = await db.query<{ message_ids: string[]; status: string }>("select message_ids, status from conversation_buffers");
    expect(b.rows[0]).toEqual({ message_ids: [m3], status: "pending" });

    await due();
    const again = await svc<{ version: number; message_ids: string[] }>("select * from claim_due_buffers()");
    const done = await svc<{ complete_buffer: string }>("select complete_buffer($1, $2, $3::uuid[])", [conv, again.rows[0].version, again.rows[0].message_ids]);
    expect(done.rows[0].complete_buffer).toBe("idle");
  });

  it("espera a que la media esté procesada antes de tomar el lote", async () => {
    const m = await msg("foto de la lista", { status: "pending" });
    await svc("select * from bump_buffer($1, $2, true)", [conv, m]);
    await due();
    expect((await svc("select * from claim_due_buffers()")).rows).toHaveLength(0);
    await db.query("update messages set media = jsonb_set(media, '{status}', '\"processed\"') where id = $1", [m]);
    expect((await svc("select * from claim_due_buffers()")).rows).toHaveLength(1);
  });

  it("nunca espera más que max_wait desde el primer mensaje", async () => {
    await db.query("update conversation_buffers set status = 'idle', message_ids = '{}'");
    await db.query("update agent_settings set buffer_delay_ms = 60000, buffer_max_wait_ms = 10000");
    const m = await msg("uno");
    const r = await svc<{ secs: number }>("select extract(epoch from process_after - now())::int secs from bump_buffer($1, $2)", [conv, m]);
    expect(r.rows[0].secs).toBeLessThanOrEqual(10);
  });
});
