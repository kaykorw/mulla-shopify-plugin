import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * AES-256-GCM encryption for secrets stored in the database (Mulla keys, webhook secrets).
 * Format: `v1.<iv>.<tag>.<ciphertext>`, each part base64url.
 *
 * The key comes from APP_ENCRYPTION_KEY: 32 bytes as 64 hex characters or base64.
 * Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
 */
const VERSION = "v1";

export class EncryptionKeyError extends Error {}

export function parseEncryptionKey(raw: string | undefined): Buffer {
  const value = raw?.trim() ?? "";
  if (value === "") {
    throw new EncryptionKeyError(
      "APP_ENCRYPTION_KEY is not set. Generate 32 random bytes as hex: " +
        "node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
    );
  }
  const key = /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, "hex") : Buffer.from(value, "base64");
  if (key.length !== 32) {
    throw new EncryptionKeyError("APP_ENCRYPTION_KEY must be 32 bytes (64 hex characters or base64).");
  }

  return key;
}

function envKey(): Buffer {
  return parseEncryptionKey(process.env.APP_ENCRYPTION_KEY);
}

export function encrypt(plain: string, key: Buffer = envKey()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);

  return [VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(
    ".",
  );
}

export function decrypt(token: string, key: Buffer = envKey()): string {
  const [version, iv, tag, data] = token.split(".");
  if (version !== VERSION || !iv || !tag || data === undefined) {
    throw new Error("Encrypted value has an unknown format.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));

  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}

export function encryptOptional(plain: string | null | undefined, key?: Buffer): string | null {
  return plain ? encrypt(plain, key) : null;
}

export function decryptOptional(token: string | null | undefined, key?: Buffer): string | null {
  return token ? decrypt(token, key) : null;
}

/** Constant-time string comparison (for secrets and confirmation codes). */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");

  return left.length === right.length && timingSafeEqual(left, right);
}
