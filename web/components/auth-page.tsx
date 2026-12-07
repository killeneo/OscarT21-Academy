import { redirect } from "next/navigation";
import { Suspense } from "react";
import { providerAvailability } from "@/lib/auth/config";
import { safeNextPath } from "@/lib/auth/http";
import { decodeChoice } from "@/lib/auth/roles";
import { getSessionUser } from "@/lib/auth/session";
import { getMessages, type Locale } from "@/lib/i18n";
import { AuthForm } from "./auth-form";
import { AuthShell } from "./auth-shell";

type Props = {
  mode: "login" | "register";
  lang: Locale;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Request-time content (query string, session) lives behind Suspense so the shell can stay static. */
async function Body({ mode, lang, searchParams }: Props) {
  const query = await searchParams;
  const next = first(query.next);
  const error = first(query.error);
  // Preselection from a link: `roles` (new) or `role` (older links on the home page and in old letters).
  const choice = decodeChoice(first(query.roles) ?? first(query.role));
  const m = getMessages(lang).auth;

  let signedIn = false;
  try {
    signedIn = (await getSessionUser()) !== null;
  } catch {
    // Database unavailable: show the form; submitting will report a server error.
  }
  if (signedIn) redirect(safeNextPath(next, lang));

  const { google, telegramBot } = providerAvailability();
  return (
    <AuthForm
      mode={mode}
      lang={lang}
      m={m}
      roleTexts={getMessages(lang).accountRoles}
      detailGroups={getMessages(lang).badges.options.features}
      consent={getMessages(lang).consent}
      google={google}
      telegramBot={telegramBot}
      next={next ? safeNextPath(next, lang) : undefined}
      initialError={error && Object.hasOwn(m.errors, error) ? error : undefined}
      initialChoice={choice ?? undefined}
    />
  );
}

export function AuthPage(props: Props) {
  const messages = getMessages(props.lang);
  const m = messages.auth;
  const isRegister = props.mode === "register";
  return (
    <AuthShell
      lang={props.lang}
      brand={messages.common.brand}
      skipLabel={messages.common.skipToContent}
      m={m}
      title={isRegister ? m.registerTitle : m.loginTitle}
      subtitle={isRegister ? m.registerSubtitle : m.loginSubtitle}
    >
      <Suspense fallback={null}>
        <Body {...props} />
      </Suspense>
    </AuthShell>
  );
}
