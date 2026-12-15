import { redirect } from "next/navigation";
import { Suspense } from "react";
import { isClient, isPerson, profileKind } from "@/lib/auth/roles";
import { db } from "@/lib/auth/db";
import { getSessionUser } from "@/lib/auth/session";
import { listChildren } from "@/lib/cabinet/service";
import { MAX_CHILDREN } from "@/lib/cabinet/validate";
import { getMessages, localeNames, type Locale } from "@/lib/i18n";
import { getOwnBadges } from "@/lib/profile/badges-service";
import { listCategories } from "@/lib/search/specialists";
import { MAX_DOCUMENTS } from "@/lib/verification/files";
import { listDocuments } from "@/lib/verification/service";
import { DocumentList } from "./verification-parts";
import { UploadForm } from "./verification-forms";
import { AuthShell } from "./auth-shell";
import { ChildrenEditor } from "./cabinet-forms";
import { OnboardingForm } from "./onboarding-form";
import { ParentQuestionnaire } from "./parent-questionnaire";
import { PendingDetailsSaver } from "./pending-details-saver";
import { loadRoleProfile } from "./role-profile-data";

async function Body({ lang }: { lang: Locale }) {
  const m = getMessages(lang);
  const user = await getSessionUser().catch(() => null);
  // Server-side gate: only a signed-in user sees (and can save) a profile, and only the questionnaire of their own roles.
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(`/${lang}/onboarding`)}`);
  const kind = profileKind(user);
  if (!kind) redirect(`/${lang}/account`);

  const { initial, lock, categories, parent } = await loadRoleProfile(user, lang);
  // Details ticked on the sign-up form are taken only by an account made within the last day that has none yet.
  const { rows } = await db().query<{ fresh: boolean; has_badges: boolean }>(
    `SELECT created_at > now() - interval '1 day' AS fresh,
            EXISTS (SELECT 1 FROM profile_badges b WHERE b.user_id = u.id AND b.child_id IS NULL) AS has_badges
       FROM users u WHERE u.id = $1`,
    [user.id],
  );
  const fresh = rows[0]?.fresh === true;
  const pendingSaver = isPerson(user) ? <PendingDetailsSaver enabled={fresh && rows[0]?.has_badges === false} /> : null;

  if (kind === "parent" && parent) {
    // The parent questionnaire, with the children (one or more) added and edited right on the page.
    const children = await listChildren(user.id);
    const childCategories = (await listCategories()).map((c) => ({ slug: c.slug, name: c.name[lang] ?? c.name.ru }));
    return (
      <AuthShell lang={lang} brand={m.common.brand} skipLabel={m.common.skipToContent} m={m.auth} title={m.onboarding.parentTitle} subtitle={m.onboarding.parentQ.subtitle}>
        <ParentQuestionnaire
          lang={lang}
          m={m.onboarding}
          auth={m.auth}
          cities={m.search.cities}
          countries={m.search.countries}
          localeLabels={Object.fromEntries(Object.entries(localeNames).map(([k, v]) => [k, v.name]))}
          initial={parent}
          mode="onboarding"
          childrenBlock={
            <ChildrenEditor
              m={m.parent}
              items={children}
              categories={childCategories}
              currentYear={new Date().getUTCFullYear()}
              max={MAX_CHILDREN}
              scheduleHref={`/${lang}/account`}
              geo={{ cities: m.search.cities, countries: m.search.countries }}
            />
          }
        />
        {pendingSaver}
      </AuthShell>
    );
  }

  const titles = {
    parent: [m.onboarding.parentTitle, m.onboarding.parentText],
    individual: [m.onboarding.individualTitle, m.onboarding.individualText],
    organization: [m.onboarding.orgTitle, m.onboarding.orgText],
    specialist: [m.onboarding.specTitle, m.onboarding.specText],
  } as const;
  const [title, subtitle] = titles[kind];
  // The specialist questionnaire also holds the roles and the accessibility block (settings keep them apart).
  const ownBadges = kind === "specialist" ? await getOwnBadges(user.id) : null;
  const extras = ownBadges
    ? {
        roles: [...user.roles],
        roleTexts: m.accountRoles,
        rolesErrors: m.rolesSettings.errors,
        badges: ownBadges,
        badgesConsentAt: ownBadges.consentAt ? new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "long" }).format(ownBadges.consentAt) : null,
        badgesM: m.badges,
      }
    : undefined;
  // Diplomas and certificates of the own profile, uploaded right from the questionnaire (same API and rules as the
  // documents page): changeable only while the profile is a draft or waits for more documents. Before the profile
  // exists the list is empty and the first upload saves the questionnaire as a draft.
  const docs = kind === "specialist" ? (initial.profileId ? await listDocuments(initial.profileId) : []) : null;
  const documents = docs ? (
    <>
      <DocumentList docs={docs} m={m.verification} numbers={localeNames[lang].numbers} canDelete={lock === "none"} review />
      {lock === "none" ? <UploadForm m={m.verification} maxDocuments={MAX_DOCUMENTS} /> : <p>{m.verification.locked}</p>}
    </>
  ) : null;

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
        extras={extras}
        documents={documents}
      />
      {pendingSaver}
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
