import { redirect } from "next/navigation";
import { Suspense } from "react";
import { telegramConfig } from "@/lib/auth/config";
import { safeNextPath } from "@/lib/auth/http";
import { DEFAULT_CHOICE, decodeChoice, encodeChoice } from "@/lib/auth/roles";
import { getSessionUser } from "@/lib/auth/session";
import { telegramAuthUrl } from "@/lib/auth/telegram-result";
import { getMessages, type Locale } from "@/lib/i18n";
import { siteUrl } from "@/lib/site";
import { AuthShell } from "./auth-shell";
import styles from "./auth.module.css";
import { TelegramPanel } from "./telegram-panel";

type Query = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function Body({ lang, searchParams }: { lang: Locale; searchParams: Query }) {
  const query = await searchParams;
  const mode = first(query.mode) === "register" ? "register" : "login";
  const choice = decodeChoice(first(query.roles) ?? first(query.role)) ?? DEFAULT_CHOICE;
  const next = first(query.next);
  const messages = getMessages(lang);

  let signedIn = false;
  try {
    signedIn = (await getSessionUser()) !== null;
  } catch {
    // Database unavailable: show the page; signing in will report a server error.
  }
  if (signedIn) redirect(safeNextPath(next, lang));

  const config = telegramConfig();
  if (!config) {
    return (
      <p className={styles.alert} role="alert">
        {messages.auth.telegramNotConfigured}
      </p>
    );
  }
  const safeNext = next ? safeNextPath(next, lang) : undefined;
  // Telegram sends the browser back here with the signed data in the fragment (#tgAuthResult=…).
  const back = new URLSearchParams(mode === "register" ? { mode, roles: encodeChoice(choice) } : { mode, ...(safeNext ? { next: safeNext } : {}) });
  const authUrl = telegramAuthUrl(config.botId, new URL(siteUrl).origin, `${siteUrl}/${lang}/telegram?${back.toString()}`, lang);
  return (
    <TelegramPanel
      mode={mode}
      lang={lang}
      choice={choice}
      next={safeNext}
      authUrl={authUrl}
      m={messages.auth}
      consent={messages.consent}
    />
  );
}

export function TelegramPage({ lang, searchParams }: { lang: Locale; searchParams: Query }) {
  const messages = getMessages(lang);
  return (
    <AuthShell
      lang={lang}
      brand={messages.common.brand}
      skipLabel={messages.common.skipToContent}
      m={messages.auth}
      title={messages.auth.telegramTitle}
      subtitle={messages.auth.telegramText}
    >
      <Suspense fallback={null}>
        <Body lang={lang} searchParams={searchParams} />
      </Suspense>
    </AuthShell>
  );
}
