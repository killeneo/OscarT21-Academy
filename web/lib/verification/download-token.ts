// Short-lived authorised download URLs for qualification documents. Server-only. ADR 0015.
//
// A token binds one document to one viewer and an expiry: HMAC-SHA256(secret, "doc|<documentId>|<viewerId>|<exp>").
// The download route still requires the viewer's session and checks their permission again; the token only limits a
// copied link to its viewer and to a few minutes. Tokens are never logged.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const DOWNLOAD_TTL_SECONDS = 5 * 60;

// Kept on globalThis: in development the pages and the API routes may load this module separately.
const shared = globalThis as typeof globalThis & { __documentUrlDevSecret?: Buffer };

function secret(): Buffer | null {
  const configured = process.env.DOCUMENT_URL_SECRET?.trim();
  if (configured && configured.length >= 32) return Buffer.from(configured, "utf8");
  if (process.env.NODE_ENV === "production") return null;
  // Development: a per-process secret; links simply stop working after a restart.
  shared.__documentUrlDevSecret ??= randomBytes(32);
  return shared.__documentUrlDevSecret;
}

function mac(key: Buffer, documentId: string, viewerId: string, exp: number): Buffer {
  return createHmac("sha256", key).update(`doc|${documentId}|${viewerId}|${exp}`).digest();
}

/** `?exp=…&sig=…` for a download link valid for this viewer only, or null when no secret is configured. */
export function signDownload(documentId: string, viewerId: string, now = Date.now()): string | null {
  const key = secret();
  if (!key) return null;
  const exp = Math.floor(now / 1000) + DOWNLOAD_TTL_SECONDS;
  return `exp=${exp}&sig=${mac(key, documentId, viewerId, exp).toString("base64url")}`;
}

/** The full download path for a viewer, or null when signing is not configured. */
export function downloadUrl(documentId: string, viewerId: string): string | null {
  const q = signDownload(documentId, viewerId);
  return q ? `/api/verification/documents/${documentId}?${q}` : null;
}

/** Whether `exp`/`sig` from the query are a valid, unexpired token for this document and viewer. */
export function verifyDownload(documentId: string, viewerId: string, exp: string | null, sig: string | null, now = Date.now()): boolean {
  const key = secret();
  if (!key || !exp || !sig || !/^\d{1,12}$/.test(exp) || !/^[A-Za-z0-9_-]{43}$/.test(sig)) return false;
  const expires = Number(exp);
  const nowSec = Math.floor(now / 1000);
  if (expires < nowSec || expires > nowSec + DOWNLOAD_TTL_SECONDS) return false;
  const expected = mac(key, documentId, viewerId, expires);
  const given = Buffer.from(sig, "base64url");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Whether other signed-in users may download an approved document from a profile. Product decision pending
 * ("уточнить у мамы"); until then off: the profile shows only the title and the verified badge.
 */
export function publicDocumentDownloads(): boolean {
  return process.env.PUBLIC_DOCUMENT_DOWNLOADS?.trim().toLowerCase() === "true";
}
