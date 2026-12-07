// Private storage of qualification documents. Server-only.
//
// One driver for now: a private directory on the server's disk, outside the web root (never under public/). Files
// are named by their database id only, so no user-supplied name ever reaches the file system. A production store
// (an S3-compatible private bucket in a legally acceptable region) is chosen with the hosting ADR and plugs in
// behind the same interface. Documents must not be stored on Vercel.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export type DocumentStorage = {
  put(id: string, bytes: Uint8Array): Promise<void>;
  /** null when the file is missing. */
  get(id: string): Promise<Buffer | null>;
  remove(id: string): Promise<void>;
};

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function directory(): string | null {
  const configured = process.env.DOCUMENT_STORAGE_DIR?.trim();
  if (configured) return path.resolve(configured);
  // Development only: a git-ignored folder next to the app. Production must name the directory explicitly.
  if (process.env.NODE_ENV !== "production") return path.resolve(process.cwd(), ".data", "documents");
  return null;
}

function fileOf(dir: string, id: string): string {
  if (!ID_RE.test(id)) throw new Error("invalid document id");
  return path.join(dir, id);
}

function diskStorage(dir: string): DocumentStorage {
  return {
    async put(id, bytes) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      // wx: never overwrite an existing file; 0600: readable by the server account only.
      await writeFile(fileOf(dir, id), bytes, { flag: "wx", mode: 0o600 });
    },
    async get(id) {
      try {
        return await readFile(fileOf(dir, id));
      } catch (err) {
        if ((err as { code?: string }).code === "ENOENT") return null;
        throw err;
      }
    },
    async remove(id) {
      await rm(fileOf(dir, id), { force: true });
    },
  };
}

/**
 * The configured store, or null when uploads are not configured (production without DOCUMENT_STORAGE_DIR).
 * `area` keeps other kinds of private files (chat attachments, profile photos) in their own subdirectory of the same root.
 */
export function documentStorage(area?: "chat" | "photos"): DocumentStorage | null {
  const dir = directory();
  if (!dir) return null;
  return diskStorage(area ? path.join(dir, area) : dir);
}
