// Profile photos: pure checks and metadata removal (no imports, unit-tested with node --test).
//
// The browser already redraws the picture on a canvas (which drops every metadata block and applies the camera's
// rotation) before uploading. The server does not rely on that: it accepts only JPEG and PNG by content and removes
// the blocks that can carry a location, a camera serial or a text comment, whatever the client sent.

export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
export type PhotoMime = "image/jpeg" | "image/png";

const startsWith = (b: Uint8Array, sig: number[]) => b.length >= sig.length && sig.every((x, i) => b[i] === x);
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function sniffPhoto(bytes: Uint8Array): PhotoMime | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, PNG_SIG)) return "image/png";
  return null;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * JPEG without APP1 (EXIF, XMP), APP3–APP15 (IPTC and vendor data) and comments. APP0 (JFIF) and APP2 (the colour
 * profile) are kept. Everything from the start of the image data on is copied as it is. Null when the structure is
 * broken.
 */
export function stripJpeg(b: Uint8Array): Uint8Array | null {
  if (!startsWith(b, [0xff, 0xd8])) return null;
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) {
      i += 1; // fill byte
      continue;
    }
    // Start of scan: the compressed data follows to the end of the file.
    if (marker === 0xda) {
      parts.push(b.subarray(i));
      return concat(parts);
    }
    // Markers without a length.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(b.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (marker === 0xd9) return null; // end of image before any image data
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2 || i + 2 + len > b.length) return null;
    const drop = marker === 0xfe || marker === 0xe1 || (marker >= 0xe3 && marker <= 0xef);
    if (!drop) parts.push(b.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  return null;
}

// Chunks needed to show the picture correctly; text, time and EXIF chunks are dropped.
const PNG_KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "pHYs", "bKGD"]);

/** PNG with only the chunks above. Null when the structure is broken or there is no IEND. */
export function stripPng(b: Uint8Array): Uint8Array | null {
  if (!startsWith(b, PNG_SIG)) return null;
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
    const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
    const end = i + 12 + len;
    if (!/^[A-Za-z]{4}$/.test(type) || end > b.length) return null;
    if (PNG_KEEP.has(type)) parts.push(b.subarray(i, end));
    i = end;
    if (type === "IEND") return concat(parts);
  }
  return null;
}

/** The photo without metadata, with its type; null when it is not a well-formed JPEG or PNG. */
export function cleanPhoto(bytes: Uint8Array): { mime: PhotoMime; bytes: Uint8Array } | null {
  const mime = sniffPhoto(bytes);
  if (!mime) return null;
  const clean = mime === "image/jpeg" ? stripJpeg(bytes) : stripPng(bytes);
  return clean ? { mime, bytes: clean } : null;
}
