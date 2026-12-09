import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkNewPassword, passwordProblems, pwnedCount } from "./password-policy";

// SHA-1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
const fakeHibp = (body: string, status = 200) =>
  (async (url: string | URL | Request) => {
    expect(String(url)).toBe("https://api.pwnedpasswords.com/range/5BAA6");
    return new Response(body, { status });
  }) as typeof fetch;

describe("passwordProblems", () => {
  it("acepta una contraseña de 10+ con letras y números", () => {
    expect(passwordProblems("cable2x2.5mm")).toEqual([]);
    expect(passwordProblems("ñandú4567890")).toEqual([]);
  });
  it("rechaza cortas, sin números, sin letras o con el email", () => {
    expect(passwordProblems("abc123")).toHaveLength(1);
    expect(passwordProblems("solamenteletras")[0]).toMatch(/letras y números/);
    expect(passwordProblems("12345678901")[0]).toMatch(/letras y números/);
    expect(passwordProblems("hernan2026xx", "hernan@negocio.com")[0]).toMatch(/email/);
  });
  it("rechaza más de 72 bytes", () => {
    expect(passwordProblems("a1".repeat(40))[0]).toMatch(/máximo/);
  });
});

describe("pwnedCount (k-anonymity)", () => {
  it("encuentra el sufijo y devuelve la cantidad", async () => {
    const n = await pwnedCount("password", fakeHibp("0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:9545824\r\n"));
    expect(n).toBe(9545824);
  });
  it("0 si no aparece; null si la API falla", async () => {
    expect(await pwnedCount("password", fakeHibp("0018A45C4D1DEF81644B54AB7F969B88D65:1"))).toBe(0);
    expect(await pwnedCount("password", fakeHibp("", 503))).toBeNull();
    expect(await pwnedCount("password", (async () => { throw new Error("offline"); }) as typeof fetch)).toBeNull();
  });
});

describe("checkNewPassword", () => {
  const pw = "cable2x2.5mm";
  const hash = createHash("sha1").update(pw).digest("hex").toUpperCase();
  const hibp = (body: string) => (async () => new Response(body)) as unknown as typeof fetch;

  it("bloquea una contraseña válida que aparece en filtraciones", async () => {
    expect(await checkNewPassword(pw, null, hibp(`${hash.slice(5)}:3`))).toMatch(/filtraciones/);
  });
  it("la acepta si no aparece o si la API no responde", async () => {
    expect(await checkNewPassword(pw, null, hibp("0018A45C4D1DEF81644B54AB7F969B88D65:1"))).toBeNull();
    expect(await checkNewPassword(pw, null, (async () => { throw new Error("x"); }) as typeof fetch)).toBeNull();
  });
  it("reporta las reglas antes de consultar la API", async () => {
    expect(await checkNewPassword("corta1", null, hibp(""))).toMatch(/caracteres/);
  });
});
