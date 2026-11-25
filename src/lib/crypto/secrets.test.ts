import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "./secrets";

const key = randomBytes(32).toString("base64");

describe("secrets AES-256-GCM", () => {
  it("cifra y descifra", () => {
    const sealed = encryptSecret("pat-na1-secreto", key);
    expect(sealed.ciphertext).not.toContain("secreto");
    expect(decryptSecret(sealed, key)).toBe("pat-na1-secreto");
  });

  it("usa IV distinto en cada cifrado", () => {
    expect(encryptSecret("x", key).iv).not.toBe(encryptSecret("x", key).iv);
  });

  it("falla si el ciphertext fue alterado", () => {
    const sealed = encryptSecret("hola", key);
    const tampered = { ...sealed, ciphertext: Buffer.from("chau").toString("base64") };
    expect(() => decryptSecret(tampered, key)).toThrow();
  });

  it("falla con otra llave", () => {
    const sealed = encryptSecret("hola", key);
    expect(() => decryptSecret(sealed, randomBytes(32).toString("base64"))).toThrow();
  });

  it("rechaza llaves de largo incorrecto", () => {
    expect(() => encryptSecret("x", Buffer.from("corta").toString("base64"))).toThrow(/32 bytes/);
  });
});
