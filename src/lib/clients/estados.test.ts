import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CLIENT_ESTADO } from "../../components/ui";
import { CLIENT_ESTADO_KEYS } from "./estados";

describe("estados de cliente", () => {
  it("las etiquetas de la UI cubren todos los estados, en orden", () => {
    expect(Object.keys(CLIENT_ESTADO)).toEqual([...CLIENT_ESTADO_KEYS]);
  });
  it("coinciden con el check de contacts.estado_manual", () => {
    const sql = readFileSync(join(__dirname, "../../../supabase/migrations/20261125000100_clientes.sql"), "utf8");
    const check = sql.match(/estado_manual text check \(estado_manual in \(([^)]*)\)\)/)![1];
    const keys = [...check.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(keys).toEqual([...CLIENT_ESTADO_KEYS]);
  });
});
