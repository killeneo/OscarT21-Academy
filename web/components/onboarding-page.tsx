import { redirect } from "next/navigation";
import { Suspense } from "react";
import { isClient, isPerson, profileKind } from "@/lib/auth/roles";
import { db } from "@/lib/auth/db";
import { getSessionUser } from "@/lib/auth/session";
import { getMessages, type Locale } from "@/lib/i18n";
import { AuthShell } from "./auth-shell";
import { OnboardingForm } from "./onboarding-form";
import { PendingDetailsSaver } from "./pending-details-saver";
import { loadRoleProfile } from "./role-profile-data";

async function Body({ lang }: { lang: Locale }) {
  const m = getMessages(lang);
  const user = await getSessionUser().catch(() => null);
  // Server-side gate: only a signed-in user sees (and can save) a profile, and only the questionnaire of their own roles.
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(`/${lang}/onboarding`)}`);
  const kind = profileKind(user);
  if (!kind) redirect(`/${lang}/account`);

  const { initial, lock, categories } = await loadRoleProfile(user, lang);
  // Details ticked on the sign-up form are taken only by an account made within the last day that has none yet.
  const { rows } = await db().query<{ fresh: boolean; has_badges: boolean }>(
    `SELECT created_at > now() - interval '1 day' AS fresh,
            EXISTS (SELECT 1 FROM profile_badges b WHERE b.user_id = u.id AND b.child_id IS NULL) AS has_badges
       FROM users u WHERE u.id = $1`,
    [user.id],
  );
  const fresh = rows[0]?.fresh === true;

  const titles = {
    parent: [m.onboarding.parentTitle, m.onboarding.parentText],
    individual: [m.onboarding.individualTitle, m.onboarding.individualText],
    organization: [m.onboarding.orgTitle, m.onboarding.orgText],
    specialist: [m.onboarding.specTitle, m.onboarding.specText],
  } as const;
  const [title, subtitle] = titles[kind];

  return (
    <AuthShell lang={lang} brand={m.common.brand} skipLabel={m.common.skipToContent} m={m.auth} title={title} subtitle={subtitle}>
      <OnboardingForm
        role={kind}
        lang={lang}
        m={m.onboarding}
        auth={m.auth}
        cities={m.search.cities}
        countries={m.search.countries}
        categories={categories}
        initial={initial}
        lock={lock}
        mode="onboarding"
        needsVerification={!isClient(user) && user.email !== null && !user.emailVerified}
        groups={m.badges.options.features}
        offerPending={fresh}
      />
      {isPerson(user) ? <PendingDetailsSaver enabled={fresh && rows[0]?.has_badges === false} /> : null}
    </AuthShell>
  );
}

export function OnboardingPage({ lang }: { lang: Locale }) {
  return (
    <Suspense fallback={null}>
      <Body lang={lang} />
    </Suspense>
  );
}
