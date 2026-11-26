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
const IV_LENGTH = 12;
const KEY_LENGTH = 32;
const STRICT_BASE64_REGEX = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export class EncryptionConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EncryptionConfigError";
  }
}

function getMasterKey(): Buffer {
  const raw = process.env.ENCRYPTION_MASTER_KEY;
  const key = raw?.trim();
  if (!key) {
    throw new EncryptionConfigError(
      "ENCRYPTION_MASTER_KEY is not set (see .env.example). In production " +
        "this env var wouldn't hold a raw key at all — it would hold a KMS " +
        "key id, and wrapDataKey/unwrapDataKey below would call KMS instead " +
        "of using it directly."
    );
  }
  if (!STRICT_BASE64_REGEX.test(key)) {
    throw new EncryptionConfigError(
      "ENCRYPTION_MASTER_KEY must be valid base64 encoding exactly 32 bytes (AES-256)."
    );
  }
  const buf = Buffer.from(key, "base64");
  if (buf.length !== KEY_LENGTH) {
    throw new EncryptionConfigError(
      "ENCRYPTION_MASTER_KEY must decode to exactly 32 bytes (AES-256)."
    );
  }
  return buf;
}

// STAND-IN for a real KMS Encrypt call — wraps a per-record data key
// with the master key.
function wrapDataKey(dataKey: Buffer): { wrapped: string; iv: string } {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, getMasterKey(), iv);
  const wrapped = Buffer.concat([cipher.update(dataKey), cipher.final(), cipher.getAuthTag()]);
  return { wrapped: wrapped.toString("base64"), iv: iv.toString("base64") };
}

// STAND-IN for a real KMS Decrypt call.
function unwrapDataKey(wrapped: string, iv: string): Buffer {
  const ivBuf = Buffer.from(iv, "base64");
  const buf = Buffer.from(wrapped, "base64");
  if (ivBuf.length !== IV_LENGTH || buf.length < KEY_LENGTH + AUTH_TAG_LENGTH) {
    throw new Error("Malformed wrapped data key envelope.");
  }
  const authTag = buf.subarray(buf.length - AUTH_TAG_LENGTH);
  const ciphertext = buf.subarray(0, buf.length - AUTH_TAG_LENGTH);
  const decipher = createDecipheriv(ALGORITHM, getMasterKey(), ivBuf);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

// The shape stored in the database for any encrypted field — see
// `addressEncrypted`, `phoneEncrypted`, and EEO encrypted columns.
export type EncryptedField = {
  ciphertext: string; // base64 — the actual encrypted value + its auth tag
  iv: string; // base64 — IV used for this field's own encryption
  wrappedKey: string; // base64 — this record's one-time data key, wrapped by the master key
  wrappedKeyIv: string; // base64 — IV used when wrapping that data key
};

export function isEncryptedField(value: unknown): value is EncryptedField {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.ciphertext === "string" &&
    candidate.ciphertext.length > 0 &&
    typeof candidate.iv === "string" &&
    candidate.iv.length > 0 &&
    typeof candidate.wrappedKey === "string" &&
    candidate.wrappedKey.length > 0 &&
    typeof candidate.wrappedKeyIv === "string" &&
    candidate.wrappedKeyIv.length > 0
  );
}

// Encrypts one field's plaintext with a fresh, random, single-use data
// key (envelope encryption) — a single leaked wrapped key only ever
// exposes the one field it was generated for, not every encrypted field
// in the database.
export function encryptField(plaintext: string): EncryptedField {
  const dataKey = randomBytes(KEY_LENGTH);
  const iv = randomBytes(IV_LENGTH);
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
  if (!isEncryptedField(field)) {
    throw new Error("Malformed encrypted field payload.");
  }
  const ivBuf = Buffer.from(field.iv, "base64");
  const buf = Buffer.from(field.ciphertext, "base64");
  if (ivBuf.length !== IV_LENGTH || buf.length < AUTH_TAG_LENGTH) {
    throw new Error("Malformed encrypted field ciphertext or IV.");
  }
  const dataKey = unwrapDataKey(field.wrappedKey, field.wrappedKeyIv);
  const authTag = buf.subarray(buf.length - AUTH_TAG_LENGTH);
  const ciphertext = buf.subarray(0, buf.length - AUTH_TAG_LENGTH);
  const decipher = createDecipheriv(ALGORITHM, dataKey, ivBuf);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export function decryptFieldOrEmpty(field: unknown): string {
  if (!isEncryptedField(field)) {
    return "";
  }
  try {
    return decryptField(field);
  } catch (err) {
    if (err instanceof EncryptionConfigError) {
      throw err;
    }
    return "";
  }
}
