import { describe, expect, it } from "vitest";
import { needsMfa } from "./mfa";

describe("needsMfa", () => {
  it("el admin necesita aal2", () => {
    expect(needsMfa("admin", "aal1")).toBe(true);
    expect(needsMfa("admin", null)).toBe(true);
    expect(needsMfa("admin", "aal2")).toBe(false);
  });
  it("vendedor y viewer no", () => {
    expect(needsMfa("vendedor", "aal1")).toBe(false);
    expect(needsMfa("viewer", null)).toBe(false);
  });
});
