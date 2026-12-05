import { describe, expect, it } from "vitest";
import { channelLabel, one } from "./channel-label";

describe("channelLabel", () => {
  it("prefiere el nombre corto, luego el nombre verificado, luego el teléfono", () => {
    expect(channelLabel({ alias: "Mostrador", display_name: "Pexo", phone_e164: "+54911" })).toBe("Mostrador");
    expect(channelLabel({ alias: "  ", display_name: "Pexo", phone_e164: "+54911" })).toBe("Pexo");
    expect(channelLabel({ alias: null, display_name: null, phone_e164: "+54911" })).toBe("+54911");
    expect(channelLabel(null)).toBe("—");
  });
  it("one normaliza objeto o array", () => {
    expect(one([{ a: 1 }])).toEqual({ a: 1 });
    expect(one({ a: 1 })).toEqual({ a: 1 });
    expect(one(null)).toBeNull();
  });
});
