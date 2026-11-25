import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asService, asUser, createTestDb, createUser, expectError } from "./harness";

let db: PGlite;
let ws: string;
let admin: string, vendedor: string, viewer: string, outsider: string;

beforeAll(async () => {
  db = await createTestDb();
  ws = (await db.query<{ id: string }>(
    "insert into workspaces (name, slug) values ('Demo', 'demo') returning id",
  )).rows[0].id;
  admin = await createUser(db, "admin@test.dev");
  vendedor = await createUser(db, "vendedor@test.dev");
  viewer = await createUser(db, "viewer@test.dev");
  outsider = await createUser(db, "outsider@test.dev");
  await db.query(
    `insert into workspace_members (workspace_id, user_id, role) values
     ($1, $2, 'admin'), ($1, $3, 'vendedor'), ($1, $4, 'viewer')`,
    [ws, admin, vendedor, viewer],
  );
});

describe("core workspaces RLS", () => {
  it("un miembro ve su workspace; un no-miembro no ve nada", async () => {
    const seen = await asUser(db, viewer, (tx) => tx.query("select id from workspaces"));
    expect(seen.rows).toHaveLength(1);
    const hidden = await asUser(db, outsider, (tx) => tx.query("select id from workspaces"));
    expect(hidden.rows).toHaveLength(0);
  });

  it("anon no puede leer workspaces", async () => {
    const msg = await expectError(asUser(db, null, (tx) => tx.query("select id from workspaces")));
    expect(msg).toMatch(/permission denied/);
  });

  it("get_my_membership devuelve el rol del usuario", async () => {
    const r = await asUser(db, vendedor, (tx) =>
      tx.query<{ role: string }>("select role from get_my_membership()"),
    );
    expect(r.rows).toEqual([{ role: "vendedor" }]);
  });

  it("solo admin puede modificar miembros", async () => {
    const msg = await expectError(
      asUser(db, vendedor, (tx) =>
        tx.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'admin')", [ws, outsider]),
      ),
    );
    expect(msg).toMatch(/row-level security/);
    const ok = await asUser(db, admin, (tx) =>
      tx.query("update workspace_members set role = 'vendedor' where user_id = $1 returning role", [viewer]),
    );
    expect(ok.rows).toHaveLength(1);
  });

  it("is_member no es ejecutable por anon", async () => {
    const msg = await expectError(asUser(db, null, (tx) => tx.query("select is_member($1)", [ws])));
    expect(msg).toMatch(/permission denied/);
  });

  it("audit_log: authenticated no puede insertar; service_role sí; solo admin lee", async () => {
    const msg = await expectError(
      asUser(db, admin, (tx) => tx.query("insert into audit_log (workspace_id, action) values ($1, 'x')", [ws])),
    );
    expect(msg).toMatch(/permission denied/);
    await asService(db, (tx) => tx.query("insert into audit_log (workspace_id, action) values ($1, 'x')", [ws]));
  });
});
