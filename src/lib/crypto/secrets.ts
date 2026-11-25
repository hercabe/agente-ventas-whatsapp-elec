import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// Cifrado de tokens de integraciones (YCloud, OpenRouter) con AES-256-GCM.
// La llave vive fuera de la base (APP_ENCRYPTION_KEY en Vercel): un dump de la DB
// no expone los tokens. key_version permite rotar la llave en el futuro.

export type Sealed = {
  ciphertext: string; // base64
  iv: string; // base64 (12 bytes)
  tag: string; // base64 (16 bytes)
  keyVersion: number;
};

const ALGO = "aes-256-gcm";

function loadKey(base64Key: string): Buffer {
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== 32) {
    throw new Error("APP_ENCRYPTION_KEY debe ser de 32 bytes en base64 (openssl rand -base64 32)");
  }
  return key;
}

export function encryptSecret(plain: string, base64Key: string, keyVersion = 1): Sealed {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, loadKey(base64Key), iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    keyVersion,
  };
}

export function decryptSecret(sealed: Sealed, base64Key: string): string {
  const decipher = createDecipheriv(ALGO, loadKey(base64Key), Buffer.from(sealed.iv, "base64"));
  decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(sealed.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
