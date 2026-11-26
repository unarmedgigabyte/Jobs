import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "crypto";
import {
  encryptField,
  decryptField,
  decryptFieldOrEmpty,
  EncryptionConfigError,
  type EncryptedField,
} from "../src/lib/encryption";

const TEST_MASTER_KEY = randomBytes(32).toString("base64");
const OTHER_MASTER_KEY = randomBytes(32).toString("base64");

function withMasterKey<T>(key: string | undefined, fn: () => T): T {
  const prev = process.env.ENCRYPTION_MASTER_KEY;
  if (key === undefined) {
    delete process.env.ENCRYPTION_MASTER_KEY;
  } else {
    process.env.ENCRYPTION_MASTER_KEY = key;
  }
  try {
    return fn();
  } finally {
    if (prev === undefined) {
      delete process.env.ENCRYPTION_MASTER_KEY;
    } else {
      process.env.ENCRYPTION_MASTER_KEY = prev;
    }
  }
}

function flipFirstByte(base64: string): string {
  const buf = Buffer.from(base64, "base64");
  buf[0] = buf[0] ^ 0xff;
  return buf.toString("base64");
}

test("envelope encryption round-trips UTF-8 PII with unique keys and IVs per call", () => {
  withMasterKey(TEST_MASTER_KEY, () => {
    const plaintext = "María José Núñez — Calle Juárez #42, Querétaro (+52 442 555 0199)";
    const first = encryptField(plaintext);
    const second = encryptField(plaintext);

    assert.equal(decryptField(first), plaintext);
    assert.equal(decryptField(second), plaintext);
    assert.notEqual(first.ciphertext, second.ciphertext);
    assert.notEqual(first.iv, second.iv);
    assert.notEqual(first.wrappedKey, second.wrappedKey);
    assert.notEqual(first.wrappedKeyIv, second.wrappedKeyIv);
  });
});

test("envelope decryption rejects tampered ciphertext, IVs, wrapped key, or wrong master key", () => {
  const encrypted = withMasterKey(TEST_MASTER_KEY, () => encryptField("Hispanic or Latino"));

  withMasterKey(TEST_MASTER_KEY, () => {
    assert.throws(() =>
      decryptField({ ...encrypted, ciphertext: flipFirstByte(encrypted.ciphertext) })
    );
    assert.throws(() =>
      decryptField({ ...encrypted, iv: flipFirstByte(encrypted.iv) })
    );
    assert.throws(() =>
      decryptField({ ...encrypted, wrappedKey: flipFirstByte(encrypted.wrappedKey) })
    );
    assert.throws(() =>
      decryptField({ ...encrypted, wrappedKeyIv: flipFirstByte(encrypted.wrappedKeyIv) })
    );
  });

  withMasterKey(OTHER_MASTER_KEY, () => {
    assert.throws(() => decryptField(encrypted));
  });
});

test("envelope encryption fails loudly when ENCRYPTION_MASTER_KEY is missing or malformed", () => {
  const validEncrypted = withMasterKey(TEST_MASTER_KEY, () => encryptField("sensitive-value"));

  for (const invalidKey of [
    undefined,
    "",
    "   ",
    Buffer.from("too-short").toString("base64"),
    randomBytes(33).toString("base64"),
    "!!!not-valid-base64-even-if-long-enough-to-decode-32-bytes-after-stripping!!!",
  ]) {
    withMasterKey(invalidKey, () => {
      assert.throws(() => encryptField("secret"), EncryptionConfigError);
      assert.throws(() => decryptField(validEncrypted), EncryptionConfigError);
    });
  }
});

test("decryptField rejects malformed payloads while decryptFieldOrEmpty handles them safely", () => {
  const validEncrypted = withMasterKey(TEST_MASTER_KEY, () => encryptField("Querétaro, MX"));
  const legacyPlainFallback = {
    wrapped: Buffer.from("leaked-plaintext").toString("base64"),
    iv: "plain",
  };
  const truncatedPayload: EncryptedField = {
    ciphertext: Buffer.from("short").toString("base64"),
    iv: randomBytes(12).toString("base64"),
    wrappedKey: validEncrypted.wrappedKey,
    wrappedKeyIv: validEncrypted.wrappedKeyIv,
  };
  const tamperedPayload: EncryptedField = {
    ...validEncrypted,
    ciphertext: flipFirstByte(validEncrypted.ciphertext),
  };

  withMasterKey(TEST_MASTER_KEY, () => {
    assert.equal(decryptFieldOrEmpty(validEncrypted), "Querétaro, MX");
    assert.equal(decryptFieldOrEmpty(null), "");
    assert.equal(decryptFieldOrEmpty(undefined), "");
    assert.equal(decryptFieldOrEmpty("raw-string"), "");
    assert.equal(decryptFieldOrEmpty(legacyPlainFallback), "");
    assert.equal(decryptFieldOrEmpty(truncatedPayload), "");
    assert.equal(decryptFieldOrEmpty(tamperedPayload), "");

    assert.throws(() => decryptField(legacyPlainFallback as unknown as EncryptedField));
    assert.throws(() => decryptField(truncatedPayload));
  });

  withMasterKey(undefined, () => {
    assert.equal(decryptFieldOrEmpty(null), "");
    assert.equal(decryptFieldOrEmpty(legacyPlainFallback), "");
    assert.throws(() => decryptFieldOrEmpty(validEncrypted), EncryptionConfigError);
  });
});
