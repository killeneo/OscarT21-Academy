"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { SignupChoice } from "@/lib/auth/roles";
import type { Messages } from "@/lib/i18n";
import { useLinkToken } from "./link-token";
import { ErrorBox, InvalidLink, postJson, settleLinkToken } from "./recovery-forms";
import { RolePicker, choiceComplete, choicePayload, focusFeaturesConsent, focusFirstRole, offeredChoice } from "./role-picker";
import { featuresNeedConsent, savePendingDetails, usePendingDetails, type SignupDetails } from "./signup-details";
import styles from "./auth.module.css";

type Props = {
  lang: string;
  m: Messages["auth"];
  roleTexts: Messages["accountRoles"];
  detailGroups: Messages["badges"]["options"]["features"];
  s: Messages["signup"];
  consent: Messages["consent"];
  token: string;
  email: string;
  initialChoice: SignupChoice;
};

type GateProps = Omit<Props, "token" | "email"> & { r: Messages["recovery"] };

/** Reads the token from the mailed link, asks the server which address it belongs to, then shows the form. */
export function SignupCompleteGate({ r, ...props }: GateProps) {
  const token = useLinkToken("signup");
  const [peek, setPeek] = useState<{ token: string; email: string | null } | null>(null);

  useEffect(() => {
    if (!token) return;
    let live = true;
    void (async () => {
      let email: string | null = null;
      try {
        const res = await fetch("/api/auth/register/peek", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        });
        const data = (await res.json().catch(() => null)) as { ok?: boolean; email?: string } | null;
        email = res.ok && data?.ok && typeof data.email === "string" ? data.email : null;
      } catch {
        email = null;
      }
      if (live) setPeek({ token, email });
    })();
    return () => {
      live = false;
    };
  }, [token]);

  if (token === undefined || (token && peek?.token !== token)) {
    return (
      <p className={styles.hint} role="status">
        {props.m.submitting}
      </p>
    );
  }
  if (!token || !peek?.email) {
    return <InvalidLink text={r.invalidText} href={`/${props.lang}/register`} linkText={props.s.restart} />;
  }
  return <SignupCompleteForm {...props} token={token} email={peek.email} />;
}

/**
 * Sign-up, step 2 (opened from the mailed link): the address owner chooses the account kind and roles, name and
 * password and gives their own consent. The roles from the link are only a preselection.
 */
export function SignupCompleteForm({ lang, m, roleTexts, detailGroups, s, consent, token, email, initialChoice }: Props) {
  const router = useRouter();
  const uid = useId();
  const [choice, setChoice] = useState<SignupChoice>(() => offeredChoice(initialChoice));
  const [rolesMissing, setRolesMissing] = useState(false);
  // What was ticked on the first form in this browser comes back here (it is not in the mailed link).
  const restored = usePendingDetails();
  const [edited, setDetails] = useState<SignupDetails | null>(null);
  const details = edited ?? restored;
  const [featuresConsentMissing, setFeaturesConsentMissing] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!choiceComplete(choice)) {
      setRolesMissing(true);
      setError("roles_required");
      focusFirstRole(event.currentTarget);
      return;
    }
    if (featuresNeedConsent(choice, details)) {
      setFeaturesConsentMissing(true);
      setError("features_consent_required");
      focusFeaturesConsent(event.currentTarget);
      return;
    }
    if (!consentChecked) {
      setError("consent_required");
      return;
    }
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    const res = await postJson("/api/auth/register/complete", {
      token,
      password: String(form.get("password") ?? ""),
      displayName: String(form.get("displayName") ?? ""),
      ...choicePayload(choice),
      consent: true,
      lang,
    });
    settleLinkToken("signup", res);
    if (res.ok) {
      savePendingDetails(choice, details);
      router.replace(`/${lang}/onboarding`);
      router.refresh();
      return;
    }
    setPending(false);
    setError(res.code);
  }

  return (
    <>
      <ErrorBox m={m} code={error} id={`${uid}-error`} />
      <p className={styles.notice}>{s.forEmail.replace("{email}", email)}</p>
      <p className={styles.hint}>{s.notYou}</p>

      <form ref={formRef} className={styles.form} onSubmit={onSubmit}>
        <RolePicker
          m={roleTexts}
          value={choice}
          onChange={(next) => {
            setChoice(next);
            if (rolesMissing && choiceComplete(next)) {
              setRolesMissing(false);
              setError(null);
            }
          }}
          allowOrganization
          errorId={`${uid}-error`}
          invalid={rolesMissing}
          details={{
            value: details,
            onChange: (next) => {
              setDetails(next);
              if (featuresConsentMissing && !featuresNeedConsent(choice, next)) {
                setFeaturesConsentMissing(false);
                setError(null);
              }
            },
            groups: detailGroups,
            consentInvalid: featuresConsentMissing,
            consentErrorId: `${uid}-error`,
          }}
        />

        <div className={styles.field}>
          <label htmlFor={`${uid}-name`}>
            {m.name} <span className={styles.optional}>({m.nameOptional})</span>
          </label>
          <input id={`${uid}-name`} name="displayName" className={styles.input} autoComplete="name" maxLength={80} />
        </div>

        {/* Lets password managers save the new password under the right account. */}
        <input type="email" name="username" value={email} autoComplete="username" readOnly hidden />

        <div className={styles.field}>
          <label htmlFor={`${uid}-password`}>{m.password}</label>
          <div className={styles.passwordWrap}>
            <input
              id={`${uid}-password`}
              name="password"
              type={showPassword ? "text" : "password"}
              className={styles.input}
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              aria-describedby={`${uid}-hint`}
              required
            />
            <button type="button" className={styles.toggle} onClick={() => setShowPassword((v) => !v)} aria-pressed={showPassword}>
              {showPassword ? m.hidePassword : m.showPassword}
            </button>
          </div>
          <p id={`${uid}-hint`} className={styles.hint}>
            {m.passwordHint}
          </p>
        </div>

        <div className={styles.consent}>
          <input
            id={`${uid}-consent`}
            type="checkbox"
            checked={consentChecked}
            onChange={(e) => setConsentChecked(e.target.checked)}
            required
          />
          <label htmlFor={`${uid}-consent`}>
            {consent.before}
            <a href={`/${lang}/privacy`} target="_blank" rel="noopener">
              {consent.link}
            </a>
            {consent.after}
          </label>
        </div>

        <button type="submit" className={styles.submit} disabled={pending}>
          {pending ? m.submitting : s.submit}
        </button>
      </form>

      <p className={styles.switch}>
        {m.haveAccount} <a href={`/${lang}/login`}>{m.signIn}</a>
      </p>
    </>
  );
}
