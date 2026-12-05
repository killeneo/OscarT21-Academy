/**
 * Telegram's sign-in page (oauth.telegram.org/auth?bot_id=…&return_to=…) sends the browser back to `return_to` with
 * the signed login data in the fragment: `#tgAuthResult=<base64url JSON>`. The fragment never reaches our server or
 * proxy logs; the page reads it and posts it to /api/auth/telegram, which checks the signature (lib/auth/telegram.ts).
 * No Telegram script runs on our origin. Pure function: no DOM, no Node APIs beyond atob and TextDecoder.
 */
export type TelegramResult = { found: false } | { found: true; data: Record<string, unknown> | null };

const MARKER = /[#?&]tgAuthResult=([A-Za-z0-9\-_=]*)$/;

export function parseTelegramResult(hash: string): TelegramResult {
  const match = MARKER.exec(hash);
  if (!match) return { found: false };
  const raw = match[1];
  if (!raw || raw.length > 4096) return { found: true, data: null };
  try {
    let b64 = raw.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const binary = atob(b64);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!value || typeof value !== "object" || Array.isArray(value)) return { found: true, data: null };
    return { found: true, data: value as Record<string, unknown> };
  } catch {
    return { found: true, data: null };
  }
}

/** Address of Telegram's sign-in page for this bot; Telegram checks `origin` against the bot's domain (/setdomain). */
export function telegramAuthUrl(botId: string, origin: string, returnTo: string, lang: string): string {
  const query = new URLSearchParams({ bot_id: botId, origin, return_to: returnTo, lang });
  return `https://oauth.telegram.org/auth?${query.toString()}`;
}
