import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function key(): Buffer {
  const raw = process.env.VIDEO_ENCRYPTION_KEY?.trim();
  if (!raw) throw new Error("Не задан VIDEO_ENCRYPTION_KEY");
  return createHash("sha256").update(`${raw}:weekly-video`).digest();
}

/** AES-256-GCM: base64(iv[12] | tag[16] | шифртекст) от JSON значения. */
export function seal(value: unknown): string {
  const k = key();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", k, iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64");
}

export function unseal<T>(sealed: string): T {
  const k = key();
  const buf = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", k, buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8")) as T;
}

export function hasEncryptionKey(): boolean {
  return Boolean(process.env.VIDEO_ENCRYPTION_KEY?.trim());
}
