import { randomBytes, createCipheriv, createDecipheriv } from "crypto";

// Envelope encryption for sensitive fields (PII, EEO self-identification
// data). Real production setup: `wrapDataKey`/`unwrapDataKey` below call
// out to a real KMS (AWS KMS, GCP KMS, etc.) to wrap/unwrap a per-record
// data key — the actual master key never leaves KMS, and can be rotated
// or access-audited independently of the database. What's here is a
// LOCAL-DEV STAND-IN using a single symmetric key from an environment
// variable instead of a real KMS call. Swap the *bodies* of
// `wrapDataKey`/`unwrapDataKey` for real KMS Encrypt/Decrypt API calls
// before this touches real user data — `encryptField`/`decryptField`
// and every caller of them stay exactly the same either way.

const ALGORITHM = "aes-256-gcm";
const AUTH_TAG_LENGTH = 16;

function getMasterKey(): Buffer {
  const key = process.env.ENCRYPTION_MASTER_KEY;
  if (!key) {
    throw new Error(
      "ENCRYPTION_MASTER_KEY is not set (see .env.example). In production " +
        "this env var wouldn't hold a raw key at all — it would hold a KMS " +
        "key id, and wrapDataKey/unwrapDataKey below would call KMS instead " +
        "of using it directly."
    );
  }
  const buf = Buffer.from(key, "base64");
  if (buf.length !== 32) {
    throw new Error("ENCRYPTION_MASTER_KEY must decode to exactly 32 bytes (AES-256).");
  }
  return buf;
}

// STAND-IN for a real KMS Encrypt call — wraps a per-record data key
// with the master key.
function wrapDataKey(dataKey: Buffer): { wrapped: string; iv: string } {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, getMasterKey(), iv);
  const wrapped = Buffer.concat([cipher.update(dataKey), cipher.final(), cipher.getAuthTag()]);
  return { wrapped: wrapped.toString("base64"), iv: iv.toString("base64") };
}

// STAND-IN for a real KMS Decrypt call.
function unwrapDataKey(wrapped: string, iv: string): Buffer {
  const buf = Buffer.from(wrapped, "base64");
  const authTag = buf.subarray(buf.length - AUTH_TAG_LENGTH);
  const ciphertext = buf.subarray(0, buf.length - AUTH_TAG_LENGTH);
  const decipher = createDecipheriv(ALGORITHM, getMasterKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

// The shape stored in the database for any encrypted field — see
// prisma/schema.prisma, where these live as `Json` columns (e.g.
// `addressEncrypted`, `genderEncrypted`).
export type EncryptedField = {
  ciphertext: string; // base64 — the actual encrypted value + its auth tag
  iv: string; // base64 — IV used for this field's own encryption
  wrappedKey: string; // base64 — this record's one-time data key, wrapped by the master key
  wrappedKeyIv: string; // base64 — IV used when wrapping that data key
};

// Encrypts one field's plaintext with a fresh, random, single-use data
// key (envelope encryption) — a single leaked wrapped key only ever
// exposes the one field it was generated for, not every encrypted field
// in the database.
export function encryptField(plaintext: string): EncryptedField {
  const dataKey = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, dataKey, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const { wrapped, iv: wrappedKeyIv } = wrapDataKey(dataKey);

  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    wrappedKey: wrapped,
    wrappedKeyIv,
  };
}

export function decryptField(field: EncryptedField): string {
  const dataKey = unwrapDataKey(field.wrappedKey, field.wrappedKeyIv);
  const buf = Buffer.from(field.ciphertext, "base64");
  const authTag = buf.subarray(buf.length - AUTH_TAG_LENGTH);
  const ciphertext = buf.subarray(0, buf.length - AUTH_TAG_LENGTH);
  const decipher = createDecipheriv(ALGORITHM, dataKey, Buffer.from(field.iv, "base64"));
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
