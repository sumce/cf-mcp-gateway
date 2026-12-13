import { HttpError } from "../types";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const VERSION = "gcm-v1";
const IV_BYTES = 12;

function decodeBase64(value: string): Uint8Array {
  try {
    const binary = atob(value);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    throw new HttpError(500, "invalid_master_key", "Credential master key is not valid base64");
  }
}

export interface MasterKeySet {
  currentVersion: string;
  keys: Map<string, CryptoKey>;
}

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

async function importKey(secret: string): Promise<CryptoKey> {
  const raw = decodeBase64(secret);
  if (raw.length !== 32) {
    throw new HttpError(500, "invalid_master_key", "CREDENTIAL_MASTER_KEY must decode to 32 bytes");
  }
  return crypto.subtle.importKey("raw", asArrayBuffer(raw), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function loadMasterKeys(env: {
  CREDENTIAL_MASTER_KEY: string;
  CREDENTIAL_KEY_VERSION?: string;
  CREDENTIAL_MASTER_KEYS?: string;
}): Promise<MasterKeySet> {
  if (!env.CREDENTIAL_MASTER_KEY) {
    throw new HttpError(500, "master_key_missing", "CREDENTIAL_MASTER_KEY is not configured");
  }
  const currentVersion = env.CREDENTIAL_KEY_VERSION || "v1";
  const keys = new Map<string, CryptoKey>();
  keys.set(currentVersion, await importKey(env.CREDENTIAL_MASTER_KEY));

  // Optional JSON map: {"v1":"base64...","v2":"base64..."}.
  // CREDENTIAL_MASTER_KEY remains the current key; old versions are decrypt-only.
  if (env.CREDENTIAL_MASTER_KEYS) {
    let oldKeys: unknown;
    try {
      oldKeys = JSON.parse(env.CREDENTIAL_MASTER_KEYS);
    } catch {
      throw new HttpError(500, "invalid_keyring", "CREDENTIAL_MASTER_KEYS must be JSON");
    }
    if (!oldKeys || typeof oldKeys !== "object" || Array.isArray(oldKeys)) {
      throw new HttpError(500, "invalid_keyring", "CREDENTIAL_MASTER_KEYS must be an object");
    }
    for (const [version, secret] of Object.entries(oldKeys)) {
      if (typeof secret !== "string" || !/^[a-zA-Z0-9._-]{1,32}$/.test(version)) {
        throw new HttpError(500, "invalid_keyring", "CREDENTIAL_MASTER_KEYS contains an invalid entry");
      }
      keys.set(version, await importKey(secret));
    }
  }
  return { currentVersion, keys };
}

function aad(appId: string, purpose: string): Uint8Array {
  return encoder.encode(`cf-mcp-gateway:${VERSION}:${appId}:${purpose}`);
}

export async function encryptSecret(
  keySet: MasterKeySet,
  appId: string,
  purpose: string,
  plaintext: string,
  version = keySet.currentVersion,
): Promise<string> {
  const key = keySet.keys.get(version);
  if (!key) throw new HttpError(500, "unknown_key_version", `Unknown credential key version: ${version}`);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: asArrayBuffer(iv), additionalData: asArrayBuffer(aad(appId, purpose)), tagLength: 128 }, key, encoder.encode(plaintext)),
  );
  const packed = new Uint8Array(iv.length + ciphertext.length);
  packed.set(iv, 0);
  packed.set(ciphertext, iv.length);
  let binary = "";
  for (const byte of packed) binary += String.fromCharCode(byte);
  return `${VERSION}.${version}.${btoa(binary)}`;
}

export async function decryptSecret(
  keySet: MasterKeySet,
  appId: string,
  purpose: string,
  encoded: string,
): Promise<{ plaintext: string; version: string; needsReencryption: boolean }> {
  const parts = encoded.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION || !parts[1] || !parts[2]) {
    throw new HttpError(500, "invalid_ciphertext", "Stored credential format is invalid");
  }
  const version = parts[1];
  const key = keySet.keys.get(version);
  if (!key) throw new HttpError(500, "unknown_key_version", `Missing credential key version: ${version}`);
  let packed: Uint8Array;
  try {
    const binary = atob(parts[2]);
    packed = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    throw new HttpError(500, "invalid_ciphertext", "Stored credential encoding is invalid");
  }
  if (packed.length <= IV_BYTES + 16) {
    throw new HttpError(500, "invalid_ciphertext", "Stored credential is truncated");
  }
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: asArrayBuffer(packed.slice(0, IV_BYTES)), additionalData: asArrayBuffer(aad(appId, purpose)), tagLength: 128 },
      key,
      asArrayBuffer(packed.slice(IV_BYTES)),
    );
    return {
      plaintext: decoder.decode(plaintext),
      version,
      needsReencryption: version !== keySet.currentVersion,
    };
  } catch {
    throw new HttpError(500, "decryption_failed", "Stored credentials cannot be decrypted with the configured key");
  }
}

export async function hmacHex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function safeEqual(a: string, b: string): boolean {
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let difference = 0;
  for (let i = 0; i < aBytes.length; i++) difference |= aBytes[i]! ^ bBytes[i]!;
  return difference === 0;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
