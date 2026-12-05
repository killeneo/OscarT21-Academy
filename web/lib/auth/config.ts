import { siteUrl, siteUrlProblem } from "@/lib/site";

/** Self-service roles. `moderator` and `admin` are never assignable through public endpoints. */
export const SELF_ROLES = ["parent", "individual", "specialist", "organization"] as const;
export type SelfRole = (typeof SELF_ROLES)[number];
export const DEFAULT_ROLE: SelfRole = "parent";

/** Version of the personal-data consent text the user agreed to (bump when the policy changes). */
export const CONSENT_VERSION = "2026-11-draft";
/** Version of the separate consent an individual gives to keep notes about their needs (ADR 0011). */
export const SELF_NEEDS_CONSENT_VERSION = "2026-12-draft";
/** Version of the separate consent to keep profile badges about features and ways of communicating (ADR 0012). */
export const BADGES_CONSENT_VERSION = "2026-12-draft";

export function isSelfRole(value: unknown): value is SelfRole {
  return typeof value === "string" && (SELF_ROLES as readonly string[]).includes(value);
}

export const isProduction = process.env.NODE_ENV === "production";

/** `__Host-` cookies require Secure + Path=/ + no Domain, so they are used only in production (HTTPS). */
export const SESSION_COOKIE = isProduction ? "__Host-session" : "session";
/**
 * Short-lived cookie holding the OAuth state + PKCE verifier. `__Host-` in production: a sibling subdomain cannot
 * plant its own state/verifier (cookie tossing) to log the victim into an attacker's account.
 */
export const GOOGLE_COOKIE = isProduction ? "__Host-google_oauth" : "google_oauth";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14;
/** A session not used for this long ends even before SESSION_TTL_SECONDS (absolute lifetime). */
export const SESSION_IDLE_SECONDS = 60 * 60 * 24 * 7;
/** `last_seen_at` is written at most this often, so ordinary page views do not each cost a database write. */
export const SESSION_TOUCH_SECONDS = 60 * 10;
/** Device cookie: marks a browser that signed in to an account before (rate-limit budget only, not a credential). */
export const DEVICE_COOKIE = isProduction ? "__Host-device" : "device";
export const DEVICE_TTL_SECONDS = 60 * 60 * 24 * 180;

export function googleConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret || siteUrlProblem()) return null;
  return { clientId, clientSecret, redirectUri: `${siteUrl}/api/auth/google/callback` };
}

export function telegramConfig() {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const botUsername = process.env.TELEGRAM_BOT_USERNAME;
  // The bot id is the number before ":" in the token; it is public (Telegram's sign-in page shows it in its URL).
  const botId = botToken?.split(":")[0] ?? "";
  if (!botToken || !botUsername || !/^\d{1,20}$/.test(botId) || siteUrlProblem()) return null;
  return { botToken, botUsername, botId };
}

/** Which providers are configured, safe to pass to client components (no secrets). */
export function providerAvailability() {
  return { google: googleConfig() !== null, telegramBot: telegramConfig()?.botUsername ?? null };
}
