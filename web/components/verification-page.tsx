import { isProfessional } from "@/lib/auth/roles";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser } from "@/lib/auth/session";
import { getMessages, localeNames, type Locale } from "@/lib/i18n";
import { listCategories } from "@/lib/search/specialists";
import { MAX_DOCUMENTS } from "@/lib/verification/files";
import { latestReason, listDocuments, ownProfile, previewCheck } from "@/lib/verification/service";
import { ownerMayUpload } from "@/lib/verification/document-review";
import { isEditable } from "@/lib/verification/state";
import { AppHeader } from "./app-header";
import { ArrowIcon } from "./icons";
import { ResendVerification } from "./resend-verification";
import { CheckList, DocumentList } from "./verification-parts";
import { SubmitReview, UploadForm } from "./verification-forms";
import cabinet from "./cabinet.module.css";
import v from "./verification.module.css";

/** The signed-in specialist's own documents and review status. Everything here is the user's own, by session. */
async function Body({ lang }: { lang: Locale }) {
  const m = getMessages(lang);
  const t = m.verification;
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(`/${lang}/verification`)}`);

  const header = <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="verification" />;
  const top = (
    <header className={cabinet.top}>
      <div>
        <p className={cabinet.eyebrow}>{m.cabinet.eyebrow}</p>
        <h1 className={cabinet.hello}>{t.title}</h1>
        <p className={cabinet.subtitle}>{t.subtitle}</p>
      </div>
    </header>
  );

  const profile = isProfessional(user) ? await ownProfile(user.id) : null;
  if (!profile) {
    return (
      <>
        {header}
        <main id="main" className={cabinet.page}>
          {top}
          <section className={`${cabinet.card} ${v.section}`}>
            <p className={cabinet.muted}>{isProfessional(user) ? t.noProfile : t.onlySpecialists}</p>
            {isProfessional(user) ? (
              <a href={`/${lang}/onboarding`} className={cabinet.linkAll}>
                {t.fillProfile} <ArrowIcon className={cabinet.arrow} />
              </a>
            ) : null}
          </section>
        </main>
      </>
    );
  }

  const editable = isEditable(profile.status);
  const [docs, report, reason, categories] = await Promise.all([
    listDocuments(profile.id),
    editable ? previewCheck(profile.id) : Promise.resolve(null),
    latestReason(profile.id, profile.status),
    listCategories({ includeHidden: true }),
  ]);
  const categoryName = categories.find((c) => c.slug === profile.category)?.name;
  const statusNote = m.cabinet.statusNote[profile.status as keyof typeof m.cabinet.statusNote];
  const warn = profile.status === "needs_documents" || profile.status === "rejected" || profile.status === "blocked";
  const unverified = user.email !== null && !user.emailVerified;
  const numbers = localeNames[lang].numbers;

  return (
    <>
      {header}
      <main id="main" className={cabinet.page}>
        {top}
        <div className={v.stack}>
          <section className={cabinet.card} aria-labelledby="ver-status">
            <div className={cabinet.cardHead}>
              <h2 id="ver-status" className={cabinet.cardTitle}>
                {t.statusTitle}
              </h2>
              <p className={cabinet.muted}>{m.onboarding.statuses[profile.status]}</p>
            </div>
            {statusNote ? <p className={`${cabinet.note} ${warn ? cabinet.noteWarn : ""}`}>{statusNote}</p> : null}
            {reason ? (
              <div className={v.reason}>
                <strong>{t.reasonLabel}</strong>
                {reason}
              </div>
            ) : null}
          </section>

          <div className={v.two}>
            <section className={cabinet.card} aria-labelledby="ver-docs">
              <h2 id="ver-docs" className={cabinet.cardTitle}>
                {t.docsTitle}
              </h2>
              <p className={`${v.privacy} ${v.section}`}>{t.privacy}</p>
              <p className={v.intro}>{t.review.ownerNote}</p>
              <DocumentList docs={docs} m={t} numbers={numbers} canDelete={editable} review />
              {ownerMayUpload(profile.status) ? (
                <div className={v.section}>
                  <h3 className={cabinet.cardTitle} style={{ fontSize: "1.1rem" }}>
                    {t.uploadTitle}
                  </h3>
                  <div className={v.section}>
                    <UploadForm m={t} maxDocuments={MAX_DOCUMENTS} />
                  </div>
                </div>
              ) : (
                <p className={v.intro}>{t.review.uploadBlocked}</p>
              )}
            </section>

            <div className={v.stack} style={{ marginTop: 0 }}>
              <section className={cabinet.card} aria-labelledby="ver-basis">
                <h2 id="ver-basis" className={cabinet.cardTitle}>
                  {t.basisTitle}
                </h2>
                <dl className={`${v.facts} ${v.section}`}>
                  <div>
                    <dt>{m.moderation.fields.displayName}</dt>
                    <dd>{profile.displayName}</dd>
                  </div>
                  <div>
                    <dt>{m.moderation.fields.category}</dt>
                    <dd>{categoryName ? (categoryName[lang] ?? categoryName.ru) : profile.category}</dd>
                  </div>
                  <div>
                    <dt>{m.moderation.fields.education}</dt>
                    <dd>{profile.education || t.notFilled}</dd>
                  </div>
                  <div>
                    <dt>{m.moderation.fields.workplace}</dt>
                    <dd>{profile.workplace || t.notFilled}</dd>
                  </div>
                  <div>
                    <dt>{m.moderation.fields.qualification}</dt>
                    <dd>{profile.qualification || t.notFilled}</dd>
                  </div>
                </dl>
                {editable ? (
                  <a href={`/${lang}/settings`} className={cabinet.linkAll}>
                    {t.editBasis} <ArrowIcon className={cabinet.arrow} />
                  </a>
                ) : null}
              </section>

              {editable && report ? (
                <section className={cabinet.card} aria-labelledby="ver-check">
                  <h2 id="ver-check" className={cabinet.cardTitle}>
                    {t.checkTitle}
                  </h2>
                  <p className={v.intro}>{t.checkIntro}</p>
                  <CheckList report={report} m={t} />
                  {unverified ? (
                    <div className={cabinet.note} id="ver-email" style={{ marginTop: 16 }}>
                      <p style={{ margin: "0 0 8px" }}>{t.verifyEmailFirst}</p>
                      <ResendVerification lang={lang} label={m.onboarding.resend} doneLabel={m.onboarding.resent} errorLabel={m.auth.errors.rate_limited} compact />
                    </div>
                  ) : null}
                  <SubmitReview m={t} disabled={unverified} describedBy={unverified ? "ver-email" : undefined} />
                </section>
              ) : null}
            </div>
          </div>
        </div>
      </main>
    </>
  );
}

export function VerificationPage({ lang }: { lang: Locale }) {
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
