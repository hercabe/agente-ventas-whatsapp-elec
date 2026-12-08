import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const ROOT = join(__dirname, "..", "..");
const MIGRATIONS_DIR = join(ROOT, "supabase", "migrations");

/**
 * Levanta un Postgres en memoria (PGlite), aplica el shim de Supabase y todas
 * las migraciones de supabase/migrations en orden. Las partes que dependen de
 * extensiones que PGlite no tiene (pg_cron, pg_net, vault) se autoprotegen en
 * el propio SQL con chequeos a pg_available_extensions.
 */
export async function createTestDb(): Promise<PGlite> {
  const db = new PGlite({ extensions: { vector, pg_trgm, unaccent, pgcrypto } });
  await db.exec(readFileSync(join(__dirname, "supabase-shim.sql"), "utf8"));

  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    try {
      await db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
    } catch (e) {
      throw new Error(`Migración ${file} falló: ${(e as Error).message}`);
    }
  }
  return db;
}

export async function createUser(db: PGlite, email: string): Promise<string> {
  const r = await db.query<{ id: string }>(
    "insert into auth.users (email) values ($1) returning id",
    [email],
  );
  return r.rows[0].id;
}

type Runner = Transaction;

/** Ejecuta `fn` como un usuario autenticado (rol `authenticated` + JWT sub). Siempre hace rollback. */
export async function asUser<T>(
  db: PGlite,
  userId: string | null,
  fn: (tx: Runner) => Promise<T>,
): Promise<T> {
  return runAs(db, userId ? "authenticated" : "anon", userId, fn);
}

/** Como asUser pero con una sesión SIN segundo factor (JWT aal1: solo contraseña o código por email). */
export async function asUserAal1<T>(db: PGlite, userId: string, fn: (tx: Runner) => Promise<T>): Promise<T> {
  return runAs(db, "authenticated", userId, fn, false, "aal1");
}

/** Ejecuta `fn` como service_role (equivale a la secret key). Siempre hace rollback. */
export async function asService<T>(db: PGlite, fn: (tx: Runner) => Promise<T>): Promise<T> {
  return runAs(db, "service_role", null, fn);
}

/** Igual que asUser pero confirma la transacción (para encadenar pasos de un flujo). */
export async function commitAsUser<T>(db: PGlite, userId: string, fn: (tx: Runner) => Promise<T>): Promise<T> {
  return runAs(db, "authenticated", userId, fn, true);
}

/** service_role con commit. */
export async function commitAsService<T>(db: PGlite, fn: (tx: Runner) => Promise<T>): Promise<T> {
  return runAs(db, "service_role", null, fn, true);
}

const ROLLBACK = Symbol("rollback");

async function runAs<T>(
  db: PGlite,
  role: "anon" | "authenticated" | "service_role",
  userId: string | null,
  fn: (tx: Runner) => Promise<T>,
  commit = false,
  // Por defecto las sesiones de prueba pasaron por MFA (aal2): el admin necesita aal2 (ver 20261208000300_admin_mfa.sql).
  aal: "aal1" | "aal2" = "aal2",
): Promise<T> {
  let result: T | undefined;
  try {
    await db.transaction(async (tx) => {
      const claims = JSON.stringify({ sub: userId ?? undefined, role, ...(userId ? { aal } : {}) });
      await tx.query("select set_config('request.jwt.claims', $1, true)", [claims]);
      await tx.exec(`set local role ${role}`);
      result = await fn(tx);
      if (!commit) throw ROLLBACK;
    });
  } catch (e) {
    if (e !== ROLLBACK) throw e;
  }
  return result as T;
}

/** Devuelve el mensaje de error de una promesa que debería fallar. */
export async function expectError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("Se esperaba un error y la operación tuvo éxito");
}
