/** Public site origin for canonical, hreflang, sitemap and robots URLs. Set NEXT_PUBLIC_SITE_URL in production. */
export const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/+$/, "");

/**
 * Audit R-06: in production the localhost fallback would send Google back to localhost and put localhost links into
 * mails. Then Google and Telegram sign-in are switched off and no mail is sent, and the server logs why at start.
 * The value is inlined at build time (NEXT_PUBLIC_), so it must be set for `next build`.
 */
export function siteUrlProblem(): string | null {
  if (process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_SITE_URL) return null;
  return "NEXT_PUBLIC_SITE_URL was not set when the app was built: Google and Telegram sign-in and all mail are off until it is set and the app is rebuilt";
}
