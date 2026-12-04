// Shared answers of the lesson and diary API routes. Server-only.
import { fail } from "@/lib/auth/http";
import type { LessonError } from "./service";

export function lessonFailure(error: LessonError, issue?: string): Response {
  if (error === "invalid_input") return fail("invalid_input", 400, issue ? { issue } : undefined);
  if (error === "invalid_transition") return fail("invalid_transition", 409);
  if (error === "already_exists") return fail("already_exists", 409);
  if (error === "slot_taken") return fail("slot_taken", 409);
  return fail("not_found", 404);
}
