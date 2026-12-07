import { Suspense } from "react";
import { DEFAULT_CHOICE, decodeChoice } from "@/lib/auth/roles";
import { getMessages, type Locale } from "@/lib/i18n";
import { AuthShell } from "./auth-shell";
import { SignupCompleteGate } from "./signup-complete-form";

type Query = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Request-time part: only the preselected roles are read here; the token is read and checked in the browser. */
async function Body({ lang, searchParams }: { lang: Locale; searchParams: Query }) {
  const query = await searchParams;
  const choice = decodeChoice(first(query.roles) ?? first(query.role)) ?? DEFAULT_CHOICE;
  const m = getMessages(lang);
  return (
    <SignupCompleteGate
      lang={lang}
      m={m.auth}
      roleTexts={m.accountRoles}
      detailGroups={m.badges.options.features}
      s={m.signup}
      r={m.recovery}
      consent={m.consent}
      initialChoice={choice}
    />
  );
}

export function SignupCompletePage({ lang, searchParams }: { lang: Locale; searchParams: Query }) {
  const m = getMessages(lang);
  return (
    <AuthShell
      lang={lang}
      brand={m.common.brand}
      skipLabel={m.common.skipToContent}
      m={m.auth}
      title={m.signup.title}
      subtitle={m.signup.subtitle}
    >
      <Suspense fallback={null}>
        <Body lang={lang} searchParams={searchParams} />
      </Suspense>
    </AuthShell>
  );
}
