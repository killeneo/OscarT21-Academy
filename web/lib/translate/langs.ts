// Pure rules of message translation (no imports, unit-tested with node --test).

export const PROVIDER_LANGS = ["ru", "en", "uz", "uzbcyr", "ky", "kk"] as const;
export type ProviderLang = (typeof PROVIDER_LANGS)[number];

export type Target = {
  /** Code sent to the provider and stored with the cached translation. */
  provider: ProviderLang;
  /** BCP 47 tag for the `lang` attribute of the translated text (screen-reader pronunciation). */
  html: string;
  /** True when the reader's language is not available and a related one is used (Karakalpak → Uzbek). */
  fallback: boolean;
};

/**
 * The language a message is translated into for a reader with this interface locale. No provider offers Karakalpak
 * (checked 2026-11-29), so Karakalpak readers get Uzbek (Latin), a closely related language, and the UI says so.
 */
export function targetFor(locale: string): Target | null {
  switch (locale) {
    case "ru":
      return { provider: "ru", html: "ru", fallback: false };
    case "en":
      return { provider: "en", html: "en", fallback: false };
    case "uz":
      return { provider: "uz", html: "uz", fallback: false };
    case "uz-cyrl":
      return { provider: "uzbcyr", html: "uz-Cyrl", fallback: false };
    case "kaa":
      return { provider: "uz", html: "uz", fallback: true };
    case "ky":
      return { provider: "ky", html: "ky", fallback: false };
    case "kk":
      return { provider: "kk", html: "kk", fallback: false };
    default:
      return null;
  }
}

/** Whether the provider said the text already is in the target language (no translation to show). */
export function sameLanguage(detected: string | null, target: ProviderLang): boolean {
  if (!detected) return false;
  const d = detected.toLowerCase();
  if (target === "uzbcyr") return d === "uzbcyr";
  return d === target;
}

/** Daily limit for the whole server, from the environment; a safe default when unset or invalid. */
export function dailyLimit(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n <= 1_000_000 ? n : 2000;
}
