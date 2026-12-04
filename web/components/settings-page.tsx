import { redirect } from "next/navigation";
import { Suspense } from "react";
import { db } from "@/lib/auth/db";
import { getSessionUser } from "@/lib/auth/session";
import { getMessages, localeNames, type Locale } from "@/lib/i18n";
import { EMAIL_LOCALES } from "@/lib/notifications/kinds";
import { notificationPreferences } from "@/lib/notifications/service";
import { NotificationSettingsForm } from "./notification-forms";
import { ChildrenEditor, SelfNeedsEditor, ServicesEditor, SpecialistNeedsEditor } from "./cabinet-forms";
import { BadgesEditor } from "./badges-editor";
import { EMPTY_BADGES } from "@/lib/profile/badges";
import { getOwnBadges, listChildBadges } from "@/lib/profile/badges-service";
import { getSelfNeeds, getSpecialistNeeds, listChildren, listServices } from "@/lib/cabinet/service";
import { MAX_CHILDREN, MAX_SERVICES } from "@/lib/cabinet/validate";
import { listCategories } from "@/lib/search/specialists";
import { AppHeader } from "./app-header";
import { ArrowIcon } from "./icons";
import { OnboardingForm } from "./onboarding-form";
import { loadRoleProfile } from "./role-profile-data";
import { AccountForm, PasswordForm } from "./settings-forms";
import cabinet from "./cabinet.module.css";
import styles from "./profile.module.css";
import { isClient, isSelfServiceRole } from "@/lib/auth/roles";

/** Settings of the signed-in user, for every role. Everything shown and saved here is the user's own. */
async function Body({ lang }: { lang: Locale }) {
  const m = getMessages(lang);
  const s = m.settings;
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(`/${lang}/settings`)}`);

  const { rows } = await db().query<{ has_password: boolean }>("SELECT password_hash IS NOT NULL AS has_password FROM users WHERE id = $1", [user.id]);
  const hasPassword = rows[0]?.has_password === true;
  const selfRole = isSelfServiceRole(user.role) ? user.role : null;
  const profile = selfRole ? await loadRoleProfile(user, lang) : null;
  const prefs = await notificationPreferences(user.id);
  const n = m.notifications;
  const currentYear = new Date().getUTCFullYear();
  const services = selfRole === "specialist" && profile?.specialistProfileId ? await listServices(profile.specialistProfileId) : null;
  const specialistNeeds = selfRole === "specialist" && profile?.specialistProfileId ? await getSpecialistNeeds(user.id) : null;
  const nf = new Intl.NumberFormat(localeNames[lang].numbers, { maximumFractionDigits: 0 });
  const children = selfRole === "parent" ? await listChildren(user.id) : null;
  const selfNeeds = selfRole === "individual" ? await getSelfNeeds(user.id) : null;
  const ownBadges = selfRole === "individual" || selfRole === "specialist" ? await getOwnBadges(user.id) : null;
  const childBadges = children && children.length > 0 ? await listChildBadges(user.id) : null;
  const dateFmt = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "long" });
  const childCategories = children ? (await listCategories()).map((c) => ({ slug: c.slug, name: c.name[lang] ?? c.name.ru })) : [];
  const profileText = selfRole === "specialist" ? m.onboarding.specText : selfRole === "organization" ? m.onboarding.orgText : selfRole === "individual" ? s.individualText : s.parentText;

  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} role={user.role} m={m} current="settings" />
      <main id="main" className={cabinet.page}>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{m.cabinet.eyebrow}</p>
            <h1 className={cabinet.hello}>{s.title}</h1>
            <p className={cabinet.subtitle}>{s.subtitle}</p>
          </div>
        </header>

        <div className={styles.settingsGrid}>
          <section className={cabinet.card} aria-labelledby="set-account">
            <h2 id="set-account" className={cabinet.cardTitle}>
              {s.accountTitle}
            </h2>
            <dl className={cabinet.facts} style={{ marginTop: 16 }}>
              <div>
                <dt>{m.auth.account.email}</dt>
                <dd>{user.email ?? m.auth.account.noEmail}</dd>
              </div>
            </dl>
            <p className={styles.cardIntro}>{s.emailNote}</p>
            <AccountForm m={m.auth} s={s} displayName={user.displayName} />
          </section>

          <section className={cabinet.card} aria-labelledby="set-password">
            <h2 id="set-password" className={cabinet.cardTitle}>
              {s.passwordTitle}
            </h2>
            {hasPassword ? (
              <>
                <p className={styles.cardIntro}>{s.passwordText}</p>
                <PasswordForm m={m.auth} s={s} email={user.email} />
              </>
            ) : user.email ? (
              <p className={styles.cardIntro}>
                {s.noPassword} <a href={`/${lang}/forgot-password`}>{s.noPasswordLink}</a>
              </p>
            ) : (
              <p className={styles.cardIntro}>{s.noPasswordTelegram}</p>
            )}
          </section>

          <section className={cabinet.card} aria-labelledby="set-notify">
            <h2 id="set-notify" className={cabinet.cardTitle}>
              {n.settings.title}
            </h2>
            <p className={styles.cardIntro}>{user.email && user.emailVerified ? n.settings.text : n.settings.noEmail}</p>
            {user.email && user.emailVerified ? (
              <NotificationSettingsForm
                m={n}
                notifyEmail={prefs.notifyEmail}
                locale={prefs.locale}
                locales={EMAIL_LOCALES.map((code) => ({ code, label: localeNames[code].name }))}
              />
            ) : null}
          </section>

          {services ? (
            <section className={`${cabinet.card} ${styles.settingsWide}`} aria-labelledby="set-services">
              <h2 id="set-services" className={cabinet.cardTitle}>
                {m.services.title}
              </h2>
              <p className={styles.cardIntro}>{m.services.intro}</p>
              <ServicesEditor
                m={m.services}
                services={services}
                priceTexts={Object.fromEntries(services.map((s) => [s.id, m.services.priceValue.replace("{price}", nf.format(s.price))]))}
                max={MAX_SERVICES}
              />
            </section>
          ) : null}

          {specialistNeeds ? (
            <section className={`${cabinet.card} ${styles.settingsWide}`} aria-labelledby="set-needs">
              <h2 id="set-needs" className={cabinet.cardTitle}>
                {m.profile.workWithTitle}
              </h2>
              <p className={styles.cardIntro}>{m.profile.workWithIntro}</p>
              <SpecialistNeedsEditor m={m.parent.children} initial={specialistNeeds} errors={m.parent.errors} />
            </section>
          ) : null}

          {selfNeeds ? (
            <section className={`${cabinet.card} ${styles.settingsWide}`} aria-labelledby="set-self-needs">
              <h2 id="set-self-needs" className={cabinet.cardTitle}>
                {m.individual.needsTitle}
              </h2>
              <p className={styles.cardIntro}>{m.individual.needsIntro}</p>
              <SelfNeedsEditor
                m={m.individual}
                initial={selfNeeds.needs}
                consentAt={selfNeeds.consentAt ? dateFmt.format(selfNeeds.consentAt) : null}
                errors={m.parent.errors}
              />
            </section>
          ) : null}

          {ownBadges && (selfRole === "individual" || selfRole === "specialist") ? (
            <section className={`${cabinet.card} ${styles.settingsWide}`} aria-labelledby="set-badges">
              <h2 id="set-badges" className={cabinet.cardTitle}>
                {m.badges.title}
              </h2>
              <p className={styles.cardIntro}>{m.badges.intro}</p>
              <BadgesEditor
                m={m.badges}
                mode={selfRole}
                initial={ownBadges}
                consentAt={ownBadges.consentAt ? dateFmt.format(ownBadges.consentAt) : null}
                url="/api/profile/badges"
                errors={m.parent.errors}
              />
            </section>
          ) : null}

          {children ? (
            <section className={`${cabinet.card} ${styles.settingsWide}`} aria-labelledby="set-children">
              <h2 id="set-children" className={cabinet.cardTitle}>
                {m.parent.children.title}
              </h2>
              <p className={styles.cardIntro}>{m.parent.children.intro}</p>
              <ChildrenEditor m={m.parent} items={children} categories={childCategories} currentYear={currentYear} max={MAX_CHILDREN} scheduleHref={`/${lang}/account`} />
            </section>
          ) : null}

          {children && childBadges ? (
            <section className={`${cabinet.card} ${styles.settingsWide}`} aria-labelledby="set-child-badges">
              <h2 id="set-child-badges" className={cabinet.cardTitle}>
                {m.badges.childTitle}
              </h2>
              <p className={styles.cardIntro}>{m.badges.childIntro}</p>
              {children.map((c) => {
                const b = childBadges[c.id];
                const title = c.label || m.parent.children.untitled;
                return (
                  <details key={c.id} id={`child-badges-${c.id}`} style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                    <summary style={{ cursor: "pointer", fontWeight: 700, minHeight: 32 }}>{title}</summary>
                    <BadgesEditor
                      m={m.badges}
                      mode="child"
                      initial={b ?? EMPTY_BADGES}
                      consentAt={b?.consentAt ? dateFmt.format(b.consentAt) : null}
                      url={`/api/children/${c.id}/badges`}
                      errors={m.parent.errors}
                    />
                  </details>
                );
              })}
            </section>
          ) : null}

          {selfRole && profile ? (
            <section className={`${cabinet.card} ${styles.settingsWide}`} aria-labelledby="set-profile">
              <h2 id="set-profile" className={cabinet.cardTitle}>
                {s.profileTitle}
              </h2>
              <p className={styles.cardIntro}>{profileText}</p>
              {profile.specialistProfileId ? (
                <p style={{ marginBottom: 20 }}>
                  <a href={`/${lang}/specialists/${profile.specialistProfileId}?${new URLSearchParams({ back: `/${lang}/account` })}`} className={cabinet.linkAll} style={{ marginTop: 0 }}>
                    {s.viewProfile} <ArrowIcon className={cabinet.arrow} />
                  </a>
                </p>
              ) : null}
              <OnboardingForm
                role={selfRole}
                lang={lang}
                m={m.onboarding}
                auth={m.auth}
                cities={m.search.cities}
                categories={profile.categories}
                initial={profile.initial}
                lock={profile.lock}
                mode="settings"
                needsVerification={!isClient(selfRole) && user.email !== null && !user.emailVerified}
              />
            </section>
          ) : (
            <section className={`${cabinet.card} ${styles.settingsWide}`}>
              <p className={cabinet.muted}>{m.cabinet.staffNote}</p>
            </section>
          )}
        </div>
      </main>
    </>
  );
}

export function SettingsPage({ lang }: { lang: Locale }) {
  return (
    <>
      <a className="skip-link" href="#main">
        {getMessages(lang).common.skipToContent}
      </a>
      <Suspense fallback={null}>
        <Body lang={lang} />
      </Suspense>
    </>
  );
}
