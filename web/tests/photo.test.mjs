// Unit tests for profile photos: type from content, metadata removed. Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanPhoto, sniffPhoto, stripJpeg, stripPng } from "../lib/profile/photo.ts";

const seg = (marker, payload) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload];
const ascii = (s) => [...Buffer.from(s, "latin1")];

// SOI, APP0 (JFIF), APP1 (Exif with a "GPS" marker), APP2 (ICC), COM, APP13, DQT, SOS + data, EOI.
const jpeg = Uint8Array.from([
  0xff, 0xd8,
  ...seg(0xe0, ascii("JFIF\0\x01\x01")),
  ...seg(0xe1, ascii("Exif\0\0GPS-41.3N-69.2E")),
  ...seg(0xe2, ascii("ICC_PROFILE\0x")),
  ...seg(0xfe, ascii("secret comment")),
  ...seg(0xed, ascii("Photoshop 3.0 IPTC")),
  ...seg(0xdb, [0, 1, 2, 3]),
  0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0x10, 0x20, 0x30,
  0xff, 0xd9,
]);

function chunk(type, data) {
  const len = data.length;
  return [len >>> 24, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff, ...ascii(type), ...data, 0, 0, 0, 0];
}
const png = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ...chunk("IHDR", new Array(13).fill(1)),
  ...chunk("tEXt", ascii("Author\0Someone")),
  ...chunk("eXIf", ascii("GPS")),
  ...chunk("IDAT", [1, 2, 3]),
  ...chunk("IEND", []),
]);

const text = (b) => Buffer.from(b).toString("latin1");

test("type comes from the content only", () => {
  assert.equal(sniffPhoto(jpeg), "image/jpeg");
  assert.equal(sniffPhoto(png), "image/png");
  assert.equal(sniffPhoto(Uint8Array.from(ascii("<svg onload=alert(1)>"))), null);
  assert.equal(sniffPhoto(Uint8Array.from(ascii("%PDF-1.7"))), null);
  assert.equal(cleanPhoto(Uint8Array.from(ascii("GIF89a"))), null);
});

test("JPEG: EXIF, IPTC and comments are removed; JFIF, colour profile and image data are kept", () => {
  const out = stripJpeg(jpeg);
  assert.ok(out);
  const s = text(out);
  for (const gone of ["Exif", "GPS", "secret comment", "Photoshop"]) assert.equal(s.includes(gone), false, gone);
  for (const kept of ["JFIF", "ICC_PROFILE"]) assert.equal(s.includes(kept), true, kept);
  assert.deepEqual([...out.subarray(0, 2)], [0xff, 0xd8]);
  assert.deepEqual([...out.subarray(-2)], [0xff, 0xd9]);
  assert.ok(text(out).endsWith(text(jpeg.subarray(jpeg.length - 11))));
});

test("JPEG: a broken structure is refused", () => {
  assert.equal(stripJpeg(jpeg.subarray(0, 12)), null, "cut short");
  assert.equal(stripJpeg(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff])), null, "length past the end");
  assert.equal(stripJpeg(Uint8Array.from([0xff, 0xd8, 0x00, 0x00, 0x00, 0x00])), null, "no marker");
  assert.equal(stripJpeg(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9, 0x00, 0x00])), null, "no image data");
});

test("PNG: text, EXIF and time chunks are removed; image chunks are kept", () => {
  const out = stripPng(png);
  assert.ok(out);
  const s = text(out);
  for (const gone of ["tEXt", "Someone", "eXIf"]) assert.equal(s.includes(gone), false, gone);
  for (const kept of ["IHDR", "IDAT", "IEND"]) assert.equal(s.includes(kept), true, kept);
  assert.equal(stripPng(png.subarray(0, png.length - 12)), null, "no IEND");
  const bad = Uint8Array.from(png);
  bad[8 + 4] = 0x00; // chunk type with a non-letter
  assert.equal(stripPng(bad), null);
});

test("cleanPhoto returns the cleaned bytes with their type", () => {
  const r = cleanPhoto(jpeg);
  assert.equal(r?.mime, "image/jpeg");
  assert.equal(text(r.bytes).includes("GPS"), false);
});
