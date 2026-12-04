// Machine translation provider. Server-only. ADR 0007.
//
// Yandex Cloud Translate API v2 over plain fetch (no SDK dependency). Only the message text and the target
// language are sent: no names, ids or other request data. Neither the text nor the translation is ever logged.
import type { ProviderLang } from "./langs";

export type TranslateResult = { ok: true; text: string; detected: string | null } | { ok: false; error: "not_configured" | "failed" };

type Provider = (text: string, target: ProviderLang) => Promise<TranslateResult>;

const YANDEX_URL = "https://translate.api.cloud.yandex.net/translate/v2/translate";
const TIMEOUT_MS = 8000;

function yandex(apiKey: string, folderId: string | undefined): Provider {
  return async (text, target) => {
    try {
      const res = await fetch(YANDEX_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Api-Key ${apiKey}` },
        body: JSON.stringify({ texts: [text], targetLanguageCode: target, format: "PLAIN_TEXT", ...(folderId ? { folderId } : {}) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
      if (!res.ok) {
        console.error("translation provider failed: HTTP", res.status);
        return { ok: false, error: "failed" };
      }
      const data = (await res.json().catch(() => null)) as { translations?: { text?: unknown; detectedLanguageCode?: unknown }[] } | null;
      const first = data?.translations?.[0];
      if (!first || typeof first.text !== "string" || first.text.trim() === "") return { ok: false, error: "failed" };
      return { ok: true, text: first.text, detected: typeof first.detectedLanguageCode === "string" ? first.detectedLanguageCode : null };
    } catch (err) {
      console.error("translation provider failed:", err instanceof Error ? err.name : "unknown error");
      return { ok: false, error: "failed" };
    }
  };
}

/** Development and tests only: a predictable "translation" without any network call. */
const fake: Provider = async (text, target) => ({ ok: true, text: `[${target}] ${text}`, detected: text.startsWith("[") ? target : "xx" });

/** The configured provider, or null when translation is switched off (the button is then hidden). */
export function translationProvider(): Provider | null {
  const name = process.env.TRANSLATION_PROVIDER?.trim().toLowerCase();
  if (name === "yandex") {
    const key = process.env.YANDEX_TRANSLATE_API_KEY?.trim();
    return key ? yandex(key, process.env.YANDEX_FOLDER_ID?.trim() || undefined) : null;
  }
  if (name === "fake" && process.env.NODE_ENV !== "production") return fake;
  return null;
}

export function translationEnabled(): boolean {
  return translationProvider() !== null;
}
