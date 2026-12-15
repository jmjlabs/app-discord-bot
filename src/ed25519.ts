import { createPublicKey, verify } from "node:crypto";

// ASN.1 DER SubjectPublicKeyInfo prefix for a raw 32-byte Ed25519 public key (RFC 8410)
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/**
 * Verifies Discord's mandatory `X-Signature-Ed25519` and `X-Signature-Timestamp`
 * HTTP webhook headers against the raw UTF-8 request body and 32-byte hex public key.
 * Also rejects replayed timestamps older than `maxSkewSec` (default 300s).
 */
export function verifyDiscordEd25519Request(params: {
  publicKeyHex: string;
  signatureHex: string | null;
  timestampHeader: string | null;
  rawBody: string;
  nowSec?: number;
  maxSkewSec?: number;
}): boolean {
  const { publicKeyHex, signatureHex, timestampHeader, rawBody } = params;
  if (!signatureHex || !timestampHeader) return false;
  if (!/^[0-9a-fA-F]{64}$/.test(publicKeyHex)) return false;
  if (!/^[0-9a-fA-F]{128}$/.test(signatureHex)) return false;

  const tsSec = Number.parseInt(timestampHeader, 10);
  if (!Number.isFinite(tsSec)) return false;

  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const maxSkew = params.maxSkewSec ?? 300;
  if (Math.abs(nowSec - tsSec) > maxSkew) {
    return false;
  }

  try {
    const rawPub = Buffer.from(publicKeyHex, "hex");
    const derKey = Buffer.concat([ED25519_SPKI_PREFIX, rawPub]);
    const keyObj = createPublicKey({ key: derKey, format: "der", type: "spki" });

    const message = Buffer.from(timestampHeader + rawBody, "utf8");
    const sig = Buffer.from(signatureHex, "hex");
    return verify(null, message, keyObj, sig);
  } catch {
    return false;
  }
}
