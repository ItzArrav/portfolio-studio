import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");
const KEY_FILE = path.join(DATA_DIR, "token-key");
let cachedKey: Buffer | null = null;

function key(): Buffer {
  if (cachedKey) return cachedKey;
  const fromEnv = String(process.env.TOKEN_ENCRYPTION_KEY || "").trim();
  if (fromEnv) {
    const decoded = Buffer.from(fromEnv, "base64");
    if (decoded.length === 32) {
      cachedKey = decoded;
      return cachedKey;
    }
  }
  try {
    const raw = fs.readFileSync(KEY_FILE, "utf8").trim();
    const decoded = Buffer.from(raw, "base64");
    if (decoded.length === 32) {
      cachedKey = decoded;
      return cachedKey;
    }
  } catch {
    /* create below */
  }
  const generated = crypto.randomBytes(32);
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(KEY_FILE, `${generated.toString("base64")}\n`, { mode: 0o600 });
  cachedKey = generated;
  return cachedKey;
}

export function encryptJson(value: unknown): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const plaintext = Buffer.from(JSON.stringify(value), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${ciphertext.toString("base64url")}`;
}

export function decryptJson(text: string): unknown {
  const [version, ivRaw, tagRaw, payloadRaw] = text.trim().split(":");
  if (version !== "v1" || !ivRaw || !tagRaw || !payloadRaw) {
    throw new Error("Unsupported encrypted file format.");
  }
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key(),
    Buffer.from(ivRaw, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tagRaw, "base64url"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(payloadRaw, "base64url")),
    decipher.final(),
  ]);
  return JSON.parse(plaintext.toString("utf8"));
}

export function readSecretJson<T>(file: string): { value: T; legacy: boolean } | null {
  try {
    const raw = fs.readFileSync(file, "utf8").trim();
    if (!raw) return null;
    if (raw.startsWith("{")) {
      return { value: JSON.parse(raw) as T, legacy: true };
    }
    return { value: decryptJson(raw) as T, legacy: false };
  } catch {
    return null;
  }
}

export function writeSecretJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${encryptJson(value)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
}
