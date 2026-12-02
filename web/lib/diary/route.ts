// Shared answers of the diary API routes. Server-only.
import { fail } from "@/lib/auth/http";
import type { DiaryError } from "./service";

export function diaryFailure(error: DiaryError): Response {
  if (error === "forbidden") return fail("forbidden", 403);
  if (error === "invalid_transition") return fail("invalid_transition", 409);
  return fail("not_found", 404);
}
