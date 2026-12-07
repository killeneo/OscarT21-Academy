"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { parseTelegramResult } from "@/lib/auth/telegram-result";
import type { Messages } from "@/lib/i18n";
import type { SignupChoice } from "@/lib/auth/roles";
import { TelegramLogo } from "./auth-form";
import { choicePayload } from "./role-picker";
import styles from "./auth.module.css";

type Props = {
  mode: "login" | "register";
  lang: string;
  /** Account kind and roles of a new account, chosen on the sign-up page. */
  choice: SignupChoice;
  next?: string;
  /** Telegram's own sign-in page (oauth.telegram.org); it sends the browser back here with #tgAuthResult=…. */
  authUrl: string;
  m: Messages["auth"];
  consent: Messages["consent"];
};

/** Consent given on this page survives the round trip to Telegram only in this tab; a link cannot set it. */
const CONSENT_KEY = "telegramConsent";

/**
 * Telegram sign-in without Telegram's script: the button goes to Telegram's sign-in page, which returns here with
 * the signed data in the fragment. The data is posted to our API, which checks the signature with the bot token.
 */
export function TelegramPanel({ mode, lang, choice, next, authUrl, m, consent }: Props) {
  const router = useRouter();
  const uid = useId();
  const [consentChecked, setConsentChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const started = useRef(false);
  const isRegister = mode === "register";
  const errorText = error ? (Object.hasOwn(m.errors, error) ? m.errors[error as keyof typeof m.errors] : m.errors.server_error) : null;

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const result = parseTelegramResult(window.location.hash);
    let consented = false;
    try {
      consented = sessionStorage.getItem(CONSENT_KEY) === "1";
      sessionStorage.removeItem(CONSENT_KEY);
    } catch {
      // Storage blocked: a new account then cannot be created here, signing in still works.
    }
    if (!result.found) return;
    // Drop the login data from the address bar and history.
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);

    async function submit(auth: Record<string, unknown> | null) {
      if (!auth) return setError("telegram_invalid");
      setPending(true);
      try {
        const res = await fetch("/api/auth/telegram", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ auth, ...(isRegister ? choicePayload(choice) : {}), consent: isRegister && consented }),
        });
        const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: string } } | null;
        if (res.ok && data?.ok) {
          router.replace(isRegister ? `/${lang}/onboarding` : (next ?? `/${lang}`));
          router.refresh();
          return;
        }
        setError(data?.error?.code ?? "server_error");
      } catch {
        setError("network");
      }
      setPending(false);
    }
    void submit(result.data);
  }, [choice, isRegister, lang, next, router]);

  function onStart(event: MouseEvent<HTMLAnchorElement>) {
    if (pending) return event.preventDefault();
    if (isRegister && !consentChecked) {
      event.preventDefault();
      setError("consent_required");
      return;
    }
    try {
      if (isRegister) sessionStorage.setItem(CONSENT_KEY, "1");
      else sessionStorage.removeItem(CONSENT_KEY);
    } catch {
      // See above.
    }
  }

  const other = isRegister
    ? { text: m.haveAccount, link: m.signIn, href: `/${lang}/login` }
    : { text: m.noAccount, link: m.createAccount, href: `/${lang}/register` };

  return (
    <>
      <div aria-live="polite">
        {errorText ? <p className={styles.alert}>{errorText}</p> : null}
        {pending ? (
          <p className={styles.notice} role="status">
            {m.submitting}
          </p>
        ) : null}
      </div>

      {isRegister ? (
        <div className={styles.consent}>
          <input id={`${uid}-consent`} type="checkbox" checked={consentChecked} onChange={(e) => setConsentChecked(e.target.checked)} />
          <label htmlFor={`${uid}-consent`}>
            {consent.before}
            <a href={`/${lang}/privacy`} target="_blank" rel="noopener">
              {consent.link}
            </a>
            {consent.after}
          </label>
        </div>
      ) : null}

      <div className={styles.socials}>
        <a className={styles.social} href={authUrl} onClick={onStart} aria-disabled={pending || undefined}>
          <TelegramLogo />
          {m.telegram}
        </a>
      </div>

      <p className={styles.switch}>
        {other.text} <a href={other.href}>{other.link}</a>
      </p>
    </>
  );
}
