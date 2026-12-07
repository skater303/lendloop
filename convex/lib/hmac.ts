/**
 * Two-way HMAC-SHA256 signing & verification using the standard Web Crypto API.
 * Works identically in Convex's V8 runtime, Next.js Edge/Node, and Vitest.
 *
 * Canonical signed message format: `${timestamp}.${rawBody}`
 * Headers:
 *   X-LendLoop-Timestamp: Unix epoch seconds (string)
 *   X-LendLoop-Signature: Lowercase hex HMAC-SHA256 digest
 */

export const HMAC_SIGNATURE_HEADER = "X-LendLoop-Signature";
export const HMAC_TIMESTAMP_HEADER = "X-LendLoop-Timestamp";
export const HMAC_EVENT_ID_HEADER = "X-LendLoop-Event-Id";
export const DEFAULT_MAX_SKEW_SECONDS = 300; // 5-minute replay window

const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/** Constant-time byte comparison to prevent timing side channels. */
function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function computeHmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

export async function signHmacPayload(
  secret: string,
  rawBody: string,
  timestampSec: number = Math.floor(Date.now() / 1000)
): Promise<{ timestamp: number; signature: string }> {
  if (!secret || secret.length < 16) {
    throw new Error("HMAC_SECRET_MISCONFIGURED");
  }
  const canonical = `${timestampSec}.${rawBody}`;
  const signature = await computeHmacHex(secret, canonical);
  return { timestamp: timestampSec, signature };
}

export type VerifyHmacResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "MISSING_SECRET"
        | "MISSING_HEADERS"
        | "INVALID_TIMESTAMP"
        | "TIMESTAMP_EXPIRED"
        | "INVALID_SIGNATURE_FORMAT"
        | "SIGNATURE_MISMATCH";
    };

export async function verifyHmacSignature(params: {
  secret: string | undefined;
  rawBody: string;
  signatureHeader: string | null | undefined;
  timestampHeader: string | null | undefined;
  nowSec?: number;
  maxSkewSeconds?: number;
}): Promise<VerifyHmacResult> {
  const {
    secret,
    rawBody,
    signatureHeader,
    timestampHeader,
    nowSec = Math.floor(Date.now() / 1000),
    maxSkewSeconds = DEFAULT_MAX_SKEW_SECONDS,
  } = params;

  if (!secret) {
    return { ok: false, reason: "MISSING_SECRET" };
  }
  if (!signatureHeader || !timestampHeader) {
    return { ok: false, reason: "MISSING_HEADERS" };
  }

  const parsedTs = Number(timestampHeader);
  if (!Number.isInteger(parsedTs) || parsedTs <= 0) {
    return { ok: false, reason: "INVALID_TIMESTAMP" };
  }

  if (Math.abs(nowSec - parsedTs) > maxSkewSeconds) {
    return { ok: false, reason: "TIMESTAMP_EXPIRED" };
  }

  const providedBytes = hexToBytes(signatureHeader.trim());
  if (!providedBytes) {
    return { ok: false, reason: "INVALID_SIGNATURE_FORMAT" };
  }

  const expectedHex = await computeHmacHex(secret, `${parsedTs}.${rawBody}`);
  const expectedBytes = hexToBytes(expectedHex);
  if (!expectedBytes || !timingSafeEqualBytes(providedBytes, expectedBytes)) {
    return { ok: false, reason: "SIGNATURE_MISMATCH" };
  }

  return { ok: true };
}
