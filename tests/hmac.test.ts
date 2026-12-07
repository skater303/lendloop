import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_SKEW_SECONDS,
  signHmacPayload,
  verifyHmacSignature,
} from "../convex/lib/hmac";

const TEST_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("HMAC-SHA256 two-way webhook signing and verification", () => {
  it("accepts a validly signed payload within the replay window", async () => {
    const nowSec = 1_760_000_000;
    const body = JSON.stringify({ loanId: "loan_123", status: "approved" });

    const { signature, timestamp } = await signHmacPayload(TEST_SECRET, body, nowSec);
    const result = await verifyHmacSignature({
      secret: TEST_SECRET,
      rawBody: body,
      signatureHeader: signature,
      timestampHeader: String(timestamp),
      nowSec: nowSec + 30,
    });

    expect(result).toEqual({ ok: true });
  });

  it("rejects tampered payloads", async () => {
    const nowSec = 1_760_000_000;
    const body = JSON.stringify({ loanId: "loan_123", status: "approved" });
    const { signature, timestamp } = await signHmacPayload(TEST_SECRET, body, nowSec);

    const tamperedBody = JSON.stringify({ loanId: "loan_123", status: "returned" });
    const result = await verifyHmacSignature({
      secret: TEST_SECRET,
      rawBody: tamperedBody,
      signatureHeader: signature,
      timestampHeader: String(timestamp),
      nowSec,
    });

    expect(result).toEqual({ ok: false, reason: "SIGNATURE_MISMATCH" });
  });

  it("rejects signatures created with a different secret", async () => {
    const nowSec = 1_760_000_000;
    const body = JSON.stringify({ event: "overdue" });
    const otherSecret = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
    const { signature, timestamp } = await signHmacPayload(otherSecret, body, nowSec);

    const result = await verifyHmacSignature({
      secret: TEST_SECRET,
      rawBody: body,
      signatureHeader: signature,
      timestampHeader: String(timestamp),
      nowSec,
    });

    expect(result).toEqual({ ok: false, reason: "SIGNATURE_MISMATCH" });
  });

  it("refuses to sign with a weak short secret (< 16 chars)", async () => {
    await expect(signHmacPayload("too_short", "{}")).rejects.toThrow(
      /HMAC_SECRET_MISCONFIGURED/
    );
  });

  it("rejects replayed requests outside the allowed timestamp window", async () => {
    const nowSec = 1_760_000_000;
    const body = JSON.stringify({ event: "request_created" });
    const { signature, timestamp } = await signHmacPayload(TEST_SECRET, body, nowSec);

    const expired = await verifyHmacSignature({
      secret: TEST_SECRET,
      rawBody: body,
      signatureHeader: signature,
      timestampHeader: String(timestamp),
      nowSec: nowSec + DEFAULT_MAX_SKEW_SECONDS + 1,
    });

    expect(expired).toEqual({ ok: false, reason: "TIMESTAMP_EXPIRED" });
  });

  it("rejects missing or malformed headers", async () => {
    const result = await verifyHmacSignature({
      secret: TEST_SECRET,
      rawBody: "{}",
      signatureHeader: "not-hex",
      timestampHeader: "abc",
      nowSec: 1_760_000_000,
    });

    expect(result).toEqual({ ok: false, reason: "INVALID_TIMESTAMP" });
  });
});
