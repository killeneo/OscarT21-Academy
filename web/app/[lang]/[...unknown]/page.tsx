import { notFound } from "next/navigation";

/**
 * Any address under a language that matches no page ends here, so it gets the same localized 404 as pages that are
 * hidden from the visitor (app/[lang]/not-found.tsx) instead of the English default.
 */
export default function UnknownPage(): never {
  notFound();
}
