import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, commitAsService, createTestDb, createUser, expectError } from "./harness";

let db: PGlite;
let ws: string;
let admin: string;

beforeAll(async () => {
  db = await createTestDb();
  ws = (await db.query<{ id: string }>("insert into workspaces (name, slug) values ('Demo','demo') returning id")).rows[0].id;
  admin = await createUser(db, "admin@test.dev");
  await db.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'admin')", [ws, admin]);
});

const svc = <T,>(sql: string, params: unknown[] = []) =>
  commitAsService(db, (tx) => tx.query<T>(sql, params));

describe("cola de jobs", () => {
  it("authenticated (aun admin) no puede encolar ni reclamar", async () => {
    expect(await expectError(asUser(db, admin, (tx) => tx.query("select enqueue_job($1, 'x', '{}')", [ws])))).toMatch(/permission denied/);
    expect(await expectError(asUser(db, admin, (tx) => tx.query("select * from claim_jobs()")))).toMatch(/permission denied/);
  });

  it("enqueue es idempotente por clave", async () => {
    const a = await svc<{ id: string }>("select enqueue_job($1, 'quote.send', '{\"q\":1}', 'quote:1:rev:1') id", [ws]);
    const b = await svc<{ id: string }>("select enqueue_job($1, 'quote.send', '{\"q\":1}', 'quote:1:rev:1') id", [ws]);
    expect(a.rows[0].id).toBe(b.rows[0].id);
    const n = await db.query<{ n: number }>("select count(*)::int n from jobs");
    expect(n.rows[0].n).toBe(1);
  });

  it("claim toma solo vencidos, falla con backoff y termina en dead", async () => {
    await svc("select enqueue_job($1, 'later', '{}', null, now() + interval '1 hour')", [ws]);
    const claimed = await svc<{ id: string; type: string; attempts: number }>("select id, type, attempts from claim_jobs(10, 60)");
    expect(claimed.rows.map((r) => r.type)).toEqual(["quote.send"]);
    expect(claimed.rows[0].attempts).toBe(1);

    // Segundo claim inmediato: nada (está running con lease vigente).
    expect((await svc("select * from claim_jobs(10, 60, array['quote.send'])")).rows).toHaveLength(0);

    const id = claimed.rows[0].id;
    const st = await svc<{ s: string }>("select fail_job($1, 'boom') s", [id]);
    expect(st.rows[0].s).toBe("pending");
    const j = await db.query<{ secs: number }>("select extract(epoch from run_at - now())::int secs from jobs where id = $1", [id]);
    expect(j.rows[0].secs).toBeGreaterThan(10);

    await db.query("update jobs set attempts = max_attempts, run_at = now() where id = $1", [id]);
    const dead = await svc<{ s: string }>("select fail_job($1, 'boom final') s", [id]);
    expect(dead.rows[0].s).toBe("dead");
    await svc("select retry_dead_job($1)", [id]);
    const again = await db.query<{ status: string; attempts: number }>("select status, attempts from jobs where id = $1", [id]);
    expect(again.rows[0]).toMatchObject({ status: "pending", attempts: 0 });
  });

  it("recupera jobs con lease vencido (worker caído)", async () => {
    const id = (await svc<{ id: string }>("select enqueue_job($1, 'crash', '{}') id", [ws])).rows[0].id;
    await svc("select * from claim_jobs(10, 60, array['crash'])");
    await db.query("update jobs set locked_until = now() - interval '1 second' where id = $1", [id]);
    const re = await svc<{ attempts: number }>("select attempts from claim_jobs(10, 60, array['crash'])");
    expect(re.rows[0].attempts).toBe(2);
    await svc("select complete_job($1, '{\"ok\":true}')", [id]);
    const done = await db.query<{ status: string }>("select status from jobs where id = $1", [id]);
    expect(done.rows[0].status).toBe("succeeded");
  });
});
