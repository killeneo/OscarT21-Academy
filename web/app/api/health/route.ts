import { access, constants } from "node:fs/promises";
import { connection, NextResponse } from "next/server";
import { db } from "@/lib/auth/db";

/**
 * Liveness/readiness probe for the container healthcheck and uptime monitors. Public, so it says only "ok" or
 * "error": no versions, hostnames or error texts. Checks the database and, in production, that the private document
 * folder is configured and writable (uploads would fail otherwise).
 */
export async function GET() {
  await connection(); // never prerendered: the answer must reflect the current state
  const headers = { "Cache-Control": "no-store" };
  try {
    await Promise.race([
      db().query("SELECT 1"),
      new Promise((_, reject) => setTimeout(() => reject(new Error("database timeout")), 3000)),
    ]);
    if (process.env.NODE_ENV === "production") {
      const dir = process.env.DOCUMENT_STORAGE_DIR?.trim();
      if (!dir) throw new Error("DOCUMENT_STORAGE_DIR is not set");
      await access(dir, constants.W_OK);
    }
    return NextResponse.json({ status: "ok" }, { headers });
  } catch (err) {
    console.error("health check failed:", err instanceof Error ? err.message : "unknown error");
    return NextResponse.json({ status: "error" }, { status: 503, headers });
  }
}
