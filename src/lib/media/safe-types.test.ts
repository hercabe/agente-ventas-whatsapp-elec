import { describe, expect, it } from "vitest";
import { safeExtension, storageContentType } from "./safe-types";

describe("storageContentType", () => {
  it("respeta los tipos de WhatsApp (sin parámetros)", () => {
    expect(storageContentType("audio/ogg; codecs=opus")).toBe("audio/ogg");
    expect(storageContentType("IMAGE/JPEG")).toBe("image/jpeg");
    expect(storageContentType("application/pdf")).toBe("application/pdf");
  });

  it.each(["text/html", "image/svg+xml", "application/xhtml+xml", "text/xml", "application/javascript", "", null, undefined])(
    "%j se guarda como octet-stream",
    (m) => {
      expect(storageContentType(m)).toBe("application/octet-stream");
    },
  );
});

describe("safeExtension", () => {
  it("usa la extensión del MIME conocido", () => {
    expect(safeExtension("audio/ogg; codecs=opus", "x.html")).toBe("ogg");
  });

  it("sanea la extensión del nombre si el MIME es desconocido", () => {
    expect(safeExtension("application/zip", "pedido.ZIP")).toBe("zip");
    expect(safeExtension(null, "a./x/../b")).toBe("bin");
    expect(safeExtension(null, "sin-extension")).toBe("bin");
    expect(safeExtension(null, "a.muylargaextension")).toBe("bin");
  });
});
