import { describe, expect, it } from "vitest";
import { safeNextPath } from "./safe-next";

describe("safeNextPath", () => {
  it("acepta rutas internas", () => {
    expect(safeNextPath("/inbox")).toBe("/inbox");
    expect(safeNextPath("/presupuestos/abc?tab=1#x")).toBe("/presupuestos/abc?tab=1#x");
    expect(safeNextPath("/auth/set-password")).toBe("/auth/set-password");
  });

  it.each([
    "//evil.com",
    "/\\evil.com",
    "/\\/evil.com",
    "\\\\evil.com",
    "/\t/evil.com",
    "/\n/evil.com",
    "https://evil.com",
    "evil.com",
    "",
    "javascript:alert(1)",
  ])("rechaza %j", (v) => {
    expect(safeNextPath(v)).toBe("/dashboard");
  });

  it("rechaza no-strings", () => {
    expect(safeNextPath(null)).toBe("/dashboard");
    expect(safeNextPath(undefined, "/login")).toBe("/login");
  });
});
