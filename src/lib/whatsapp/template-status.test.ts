import { describe, expect, it } from "vitest";
import { aggregateTemplateStatus, statusFromWabaMap } from "./template-status";

describe("aggregateTemplateStatus", () => {
  it("una sola WABA: devuelve su estado", () => {
    expect(aggregateTemplateStatus(["APPROVED"])).toBe("APPROVED");
    expect(aggregateTemplateStatus(["REJECTED"])).toBe("REJECTED");
  });
  it("aprobada solo si lo está en todas las WABA", () => {
    expect(aggregateTemplateStatus(["APPROVED", "APPROVED"])).toBe("APPROVED");
    expect(aggregateTemplateStatus(["APPROVED", "PENDING"])).toBe("PENDING");
    expect(aggregateTemplateStatus(["APPROVED", undefined])).toBe("PENDING");
    expect(aggregateTemplateStatus(["PENDING", "REJECTED"])).toBe("REJECTED");
    expect(aggregateTemplateStatus(["approved", "ARCHIVED"])).toBe("ARCHIVED");
  });
  it("sin WABA conocida: pendiente", () => {
    expect(aggregateTemplateStatus([])).toBe("PENDING");
  });
});

describe("statusFromWabaMap", () => {
  it("combina según las WABA activas, ignorando las que ya no están", () => {
    expect(statusFromWabaMap({ a: "APPROVED", b: "APPROVED" }, ["a", "b"])).toBe("APPROVED");
    expect(statusFromWabaMap({ a: "APPROVED" }, ["a", "b"])).toBe("PENDING");
    expect(statusFromWabaMap({ a: "APPROVED", viejo: "REJECTED" }, ["a"])).toBe("APPROVED");
  });
});
