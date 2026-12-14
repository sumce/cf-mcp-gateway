import { safeEqual } from "../services/crypto";

export const ADMIN_PASSWORD_MIN_LENGTH = 12;
export const ADMIN_PASSWORD_MAX_LENGTH = 1024;
// PBKDF2-HMAC-SHA-256 is available in Workers Web Crypto and avoids shipping
// a native password-hashing dependency.  The work factor is intentionally
// explicit so it can be raised in a future migration without changing the
// stored format.
export const ADMIN_PASSWORD_ITERATIONS = 120_000;

const encoder = new TextEncoder();

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

export function validateAdminPassword(password: string): void {
  if (password.length < ADMIN_PASSWORD_MIN_LENGTH || password.length > ADMIN_PASSWORD_MAX_LENGTH) {
    throw new Error(`Administrator password must be between ${ADMIN_PASSWORD_MIN_LENGTH} and ${ADMIN_PASSWORD_MAX_LENGTH} characters`);
  }
}

export async function hashAdminPassword(password: string): Promise<string> {
  validateAdminPassword(password);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: asArrayBuffer(salt), iterations: ADMIN_PASSWORD_ITERATIONS, hash: "SHA-256" },
    key,
    256,
  );
  return `pbkdf2-sha256$${ADMIN_PASSWORD_ITERATIONS}$${toBase64(salt)}$${toBase64(new Uint8Array(bits))}`;
}

export async function verifyAdminPassword(password: string, encoded: string): Promise<boolean> {
  if (password.length > ADMIN_PASSWORD_MAX_LENGTH) return false;
  const [scheme, rawIterations, rawSalt, rawExpected] = encoded.split("$");
  const iterations = Number(rawIterations);
  const salt = fromBase64(rawSalt || "");
  const expected = fromBase64(rawExpected || "");
  if (scheme !== "pbkdf2-sha256" || !Number.isSafeInteger(iterations) || iterations < 10_000 || iterations > 2_000_000 || !salt || !expected || expected.length !== 32) {
    return false;
  }
  try {
    const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: asArrayBuffer(salt), iterations, hash: "SHA-256" },
      key,
      expected.length * 8,
    );
    const actual = toBase64(new Uint8Array(bits));
    return safeEqual(actual, toBase64(expected));
  } catch {
    return false;
  }
}
