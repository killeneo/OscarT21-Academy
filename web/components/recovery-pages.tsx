import { Suspense } from "react";
import { getSessionUser } from "@/lib/auth/session";
import { getMessages, type Locale } from "@/lib/i18n";
import { AuthShell } from "./auth-shell";
import { ForgotForm, ResetGate, VerifyGate } from "./recovery-forms";

function shell(lang: Locale, title: string, subtitle: string, children: React.ReactNode) {
  const m = getMessages(lang);
  return (
    <AuthShell lang={lang} brand={m.common.brand} skipLabel={m.common.skipToContent} m={m.auth} title={title} subtitle={subtitle}>
      {children}
    </AuthShell>
  );
}

export function ForgotPasswordPage({ lang }: { lang: Locale }) {
  const m = getMessages(lang);
  return shell(lang, m.recovery.forgotTitle, m.recovery.forgotSubtitle, <ForgotForm lang={lang} m={m.auth} r={m.recovery} />);
}

/** The token itself is read in the browser (link-token.ts): new links keep it in the fragment, out of server logs. */
async function TokenBody({ lang, kind }: { lang: Locale; kind: "reset" | "verify" }) {
  const m = getMessages(lang);
  if (kind === "reset") return <ResetGate lang={lang} m={m.auth} r={m.recovery} />;
  // Confirming needs the account's own session (checked again by the API); without one the page asks to sign in.
  const signedIn = (await getSessionUser().catch(() => null)) !== null;
  return <VerifyGate lang={lang} m={m.auth} r={m.recovery} signedIn={signedIn} />;
}

export function TokenPage({ lang, kind }: { lang: Locale; kind: "reset" | "verify" }) {
  const m = getMessages(lang);
  const title = kind === "reset" ? m.recovery.resetTitle : m.recovery.verifyTitle;
  const subtitle = kind === "reset" ? m.recovery.resetSubtitle : m.recovery.verifyText;
  return shell(
    lang,
    title,
    subtitle,
    <Suspense fallback={null}>
      <TokenBody lang={lang} kind={kind} />
    </Suspense>,
  );
}
