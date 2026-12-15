import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { safeNextPath } from "@/lib/auth/http";
import { getSessionUser } from "@/lib/auth/session";
import { getMessages, localeNames, type Locale } from "@/lib/i18n";
import { canReceiveRequests, openRequestId } from "@/lib/requests/service";
import { getPublicSchedule, getSpecialistProfile, listCategories, type SpecialistProfile } from "@/lib/search/specialists";
import { after } from "next/server";
import { isFavorite, listServices, recordView } from "@/lib/cabinet/service";
import { profileBadges } from "@/lib/profile/badges-service";
import { documentTitle } from "@/lib/verification/document-review";
import { downloadUrl, publicDocumentDownloads } from "@/lib/verification/download-token";
import { approvedDocuments } from "@/lib/verification/service";
import { AppHeader } from "./app-header";
import { BadgeList } from "./badge-list";
import { FavoriteButton } from "./cabinet-forms";
import { ComplaintButton } from "./complaint-dialog";
import { DocumentTitle } from "./document-title";
import { ArrowIcon, AvatarFace, ShieldIcon } from "./icons";
import { RequestForm } from "./request-form";
import { SpecialistSchedule } from "./specialist-schedule";
import cabinet from "./cabinet.module.css";
import search from "./search.module.css";
import styles from "./profile.module.css";
import { hasRole, isClient, isParent as hasParentRole } from "@/lib/auth/roles";

type Query = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
const TONES = ["gold", "teal", "emerald", "sand"] as const;

function price(p: SpecialistProfile, lang: Locale) {
  const m = getMessages(lang).search;
  const nf = new Intl.NumberFormat(localeNames[lang].numbers, { maximumFractionDigits: 0 });
  const text = p.priceTo > p.priceFrom ? fill(m.priceRange, { from: nf.format(p.priceFrom), to: nf.format(p.priceTo) }) : fill(m.priceFromOnly, { from: nf.format(p.priceFrom) });
  return `${text} ${m.currency}`;
}

async function Body({ lang, id: idPromise, searchParams }: { lang: Locale; id: Promise<string>; searchParams: Query }) {
  const id = await idPromise;
  const m = getMessages(lang);
  const s = m.search;
  const pm = m.profile;
  const query = await searchParams;
  // Only a same-site catalog path (with its filters) is accepted as the way back.
  const backRaw = first(query.back);
  const back = backRaw && /^\/[a-z-]+(\/specialists(\/compare)?|\/account)?(\?|$)/.test(backRaw) ? safeNextPath(backRaw, lang) : `/${lang}`;
  const here = `/${lang}/specialists/${encodeURIComponent(id)}`;

  const user = await getSessionUser().catch(() => null);
  // Server-side gate, as for the catalog: profiles are shown to signed-in users only.
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(here)}`);

  const p = await getSpecialistProfile(id, user.id);
  // Unknown, unpublished (draft, in review, rejected, blocked) and malformed ids all look the same.
  if (!p) notFound();

  // What the request area shows: the form for a parent who may send one, otherwise the reason why not.
  const rq = m.requests;
  const isParent = isClient(user);
  const unverifiedEmail = user.email !== null && !user.emailVerified;
  const receivable = p.isOwn ? false : await canReceiveRequests(p.id);
  const openId = isParent && receivable ? await openRequestId(user.id, p.id) : null;
  const categories = isParent && receivable && !openId && !unverifiedEmail ? (await listCategories()).map((c) => ({ slug: c.slug, name: c.name[lang] ?? c.name.ru })) : [];

  // Badges only when the specialist chose "show badges in my profile" (ADR 0012).
  // Documents only once a moderator approved them (ADR 0015); pending and rejected ones are never shown.
  const [services, favorite, schedule, badges, documents] = await Promise.all([
    listServices(p.id),
    isParent && !p.isOwn ? isFavorite(user.id, p.id) : Promise.resolve(false),
    getPublicSchedule(p.id),
    profileBadges(p.id),
    approvedDocuments(p.id),
  ]);
  // Title and badge only, unless downloads by other users are switched on (product decision pending). The owner
  // downloads their own by session; anyone else through a short-lived link signed for them.
  const documentHref = (docId: string): string | null =>
    p.isOwn ? `/api/verification/documents/${docId}` : publicDocumentDownloads() && p.isPublished ? downloadUrl(docId, user.id) : null;
  // The parent's private viewing history (module 4), written after the page is sent.
  if (isParent && p.isPublished) {
    const viewerId = user.id;
    after(() => recordView(viewerId, p.id).catch(() => {}));
  }
  const nf = new Intl.NumberFormat(localeNames[lang].numbers, { maximumFractionDigits: 0 });
  const sv = m.services;

  const tone = TONES[p.displayName.length % TONES.length];
  const cityName = s.cities[p.city as keyof typeof s.cities] ?? p.city;
  const formats = p.formats.map((f) => s.formats[f as keyof typeof s.formats] ?? f).join(", ");

  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="search" />
      <main id="main" className={cabinet.page}>
        <a href={back} className={styles.back}>
          <span aria-hidden="true">←</span> {pm.back}
        </a>

        {p.isOwn && !p.isPublished ? (
          <p className={styles.banner} role="status">
            {pm.previewNote}
          </p>
        ) : null}

        <header className={styles.hero}>
          {p.hasPhoto ? (
            // eslint-disable-next-line @next/next/no-img-element -- a session-checked image; no optimizer.
            <img src={`/api/specialists/${p.id}/photo`} alt={fill(pm.details.photoAlt, { name: p.displayName })} className={styles.photo} width={88} height={88} />
          ) : (
            <AvatarFace tone={tone} gender={p.gender} className={styles.avatar} />
          )}
          <div className={styles.heroText}>
            <h1 className={styles.name}>{p.displayName}</h1>
            <DocumentTitle prefix={p.displayName} />
            <p className={styles.category}>{p.categoryName[lang] ?? p.categoryName.ru}</p>
            {p.roles.length > 0 ? <p className={styles.category}>{p.roles.map((r) => m.accountRoles.names[r]).join(" · ")}</p> : null}
            <div className={styles.badges}>
              <p className={p.verified ? search.badgeOk : search.badgeWait}>
                {p.verified ? <ShieldIcon /> : null}
                {p.verified ? s.verified : s.notVerified}
              </p>
              {p.isDemo ? <p className={search.demo}>{s.demo}</p> : null}
            </div>
            {isParent && !p.isOwn && p.isPublished ? (
              <div style={{ marginTop: 16 }}>
                <FavoriteButton m={m.parent} specialistId={p.id} initial={favorite} />
              </div>
            ) : null}
          </div>
        </header>

        <div className={cabinet.grid}>
          <div className={styles.sectionGap}>
            <section className={cabinet.card} aria-labelledby="about-title">
              <h2 id="about-title" className={cabinet.cardTitle}>
                {pm.about}
              </h2>
              {p.headline ? <p className={styles.headline}>{p.headline}</p> : null}
              {p.bio ? <p className={styles.bio}>{p.bio}</p> : <p className={`${styles.bio} ${cabinet.muted}`}>{pm.noBio}</p>}
              {p.education ? (
                <>
                  <h3 className={cabinet.cardTitle} style={{ fontSize: "1.05rem", marginTop: 20 }}>
                    {m.onboarding.education}
                  </h3>
                  <p className={styles.bio}>{p.education}</p>
                </>
              ) : null}
              {p.skills ? (
                <>
                  <h3 className={cabinet.cardTitle} style={{ fontSize: "1.05rem", marginTop: 20 }}>
                    {pm.details.skills}
                  </h3>
                  <p className={styles.bio}>{p.skills}</p>
                </>
              ) : null}
              {p.interests ? (
                <>
                  <h3 className={cabinet.cardTitle} style={{ fontSize: "1.05rem", marginTop: 20 }}>
                    {pm.details.interests}
                  </h3>
                  <p className={styles.bio}>{p.interests}</p>
                </>
              ) : null}
              {badges ? <BadgeList m={m.badges} badges={badges} title={m.badges.profileTitle} /> : null}
              <p className={cabinet.note}>{p.verified ? pm.verifiedNote : pm.notVerifiedNote}</p>
            </section>

            {documents.length > 0 ? (
              <section className={cabinet.card} aria-labelledby="documents-title">
                <h2 id="documents-title" className={cabinet.cardTitle}>
                  {pm.documents.title}
                </h2>
                <ul className={styles.verifiedDocs}>
                  {documents.map((d) => {
                    const href = documentHref(d.id);
                    const title = documentTitle(d.fileName);
                    return (
                      <li key={d.id} className={styles.verifiedDoc}>
                        <div>
                          <p className={styles.verifiedDocTitle}>{title}</p>
                          <p className={styles.verifiedDocKind}>{m.verification.kinds[d.kind]}</p>
                        </div>
                        <p className={search.badgeOk}>
                          <ShieldIcon />
                          {pm.documents.verified}
                        </p>
                        {href ? (
                          <a className={styles.verifiedDocLink} href={href} download aria-label={`${m.verification.download}: ${title}`}>
                            {m.verification.download}
                          </a>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}

            <section className={cabinet.card} aria-labelledby="services-title">
              <h2 id="services-title" className={cabinet.cardTitle}>
                {sv.title}
              </h2>
              {services.length === 0 ? (
                <p className={styles.cardIntro}>{sv.empty}</p>
              ) : (
                <ul className={styles.services}>
                  {services.map((x) => (
                    <li key={x.id} className={styles.service}>
                      <p className={`${styles.serviceFormat} ${styles[`format_${x.format}`] ?? ""}`}>{sv.formats[x.format]}</p>
                      <h3 className={styles.serviceTitle}>{x.title}</h3>
                      {x.description ? <p className={styles.serviceText}>{x.description}</p> : null}
                      <p className={styles.serviceFoot}>
                        <span className={styles.servicePrice}>{sv.priceValue.replace("{price}", nf.format(x.price))}</span>
                        {x.durationMinutes ? <span className={styles.serviceDuration}>{sv.durationValue.replace("{n}", String(x.durationMinutes))}</span> : null}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {p.childNeeds.length > 0 ? (
              <section className={cabinet.card} aria-labelledby="workwith-title">
                <h2 id="workwith-title" className={cabinet.cardTitle}>
                  {pm.workWithPublic}
                </h2>
                <ul className={styles.workWith}>
                  {p.childNeeds.map((n) => (
                    <li key={n}>{m.parent.children.needsOptions[n as keyof typeof m.parent.children.needsOptions] ?? n}</li>
                  ))}
                </ul>
              </section>
            ) : null}

            <section className={cabinet.card} aria-labelledby="schedule-title">
              <h2 id="schedule-title" className={cabinet.cardTitle}>
                {pm.scheduleTitle}
              </h2>
              {schedule ? (
                <SpecialistSchedule m={pm} days={m.parent.availability.daysShort} timezoneName={m.parent.availability.timezones[schedule.timezone as keyof typeof m.parent.availability.timezones] ?? schedule.timezone} schedule={schedule} />
              ) : (
                <p className={styles.cardIntro}>{pm.scheduleNone}</p>
              )}
            </section>

            <section className={cabinet.card} aria-labelledby="reviews-title">
              <h2 id="reviews-title" className={cabinet.cardTitle}>
                {pm.reviews}
              </h2>
              <p className={styles.cardIntro}>
                {p.reviewsCount > 0 ? (
                  <>
                    <span aria-hidden="true">★ </span>
                    <span className="sr-only">{s.rating}: </span>
                    {p.ratingAvg.toLocaleString(localeNames[lang].numbers, { minimumFractionDigits: 1 })} · {fill(s.reviews, { n: p.reviewsCount })}
                  </>
                ) : (
                  s.noReviews
                )}
              </p>
            </section>
          </div>

          <aside className={cabinet.card} aria-labelledby="terms-title">
            <h2 id="terms-title" className={cabinet.cardTitle}>
              {pm.terms}
            </h2>
            <dl className={cabinet.facts} style={{ marginTop: 16 }}>
              <div>
                <dt>{pm.price}</dt>
                <dd>{price(p, lang)}</dd>
              </div>
              <div>
                <dt>{pm.formats}</dt>
                <dd>{formats}</dd>
              </div>
              <div>
                <dt>{pm.city}</dt>
                <dd>{cityName}</dd>
              </div>
              <div>
                <dt>{pm.experience}</dt>
                <dd>{fill(pm.years, { n: p.experienceYears })}</dd>
              </div>
              <div>
                <dt>{pm.ages}</dt>
                <dd>{fill(pm.agesRange, { from: p.ageMin, to: p.ageMax })}</dd>
              </div>
              {p.birthYear ? (
                <div>
                  <dt>{pm.details.birthYear}</dt>
                  <dd>{p.birthYear}</dd>
                </div>
              ) : null}
            </dl>
            {p.contacts.phone || p.contacts.telegram || p.contacts.email ? (
              <section aria-labelledby="contacts-title" style={{ marginTop: 24 }}>
                <h2 id="contacts-title" className={cabinet.cardTitle}>
                  {pm.details.contacts}
                </h2>
                <ul className={styles.contacts}>
                  {p.contacts.phone ? (
                    <li>
                      {pm.details.phone}: <a href={`tel:${p.contacts.phone}`}>{p.contacts.phone}</a>
                    </li>
                  ) : null}
                  {p.contacts.telegram ? (
                    <li>
                      {pm.details.telegram}:{" "}
                      <a href={`https://t.me/${p.contacts.telegram}`} rel="noopener noreferrer nofollow" target="_blank">
                        @{p.contacts.telegram}
                      </a>
                    </li>
                  ) : null}
                  {p.contacts.email ? (
                    <li>
                      {pm.details.email}: <a href={`mailto:${p.contacts.email}`}>{p.contacts.email}</a>
                    </li>
                  ) : null}
                </ul>
              </section>
            ) : null}
            {p.isOwn ? null : (
              <section aria-labelledby="request-title" style={{ marginTop: 24 }}>
                <h2 id="request-title" className={cabinet.cardTitle}>
                  {rq.form.title}
                </h2>
                {!isParent ? (
                  <p className={cabinet.muted}>{rq.form.parentOnly}</p>
                ) : !receivable ? (
                  <p className={cabinet.muted}>{rq.form.demo}</p>
                ) : openId ? (
                  <p className={cabinet.muted}>
                    {rq.form.openExists} <a href={`/${lang}/requests`}>{rq.form.myRequests}</a>
                  </p>
                ) : unverifiedEmail ? (
                  <p className={cabinet.muted}>{rq.form.unverified}</p>
                ) : (
                  <RequestForm lang={lang} m={rq} specialistId={p.id} categories={categories} defaultDirection={p.category} defaultName={user.displayName} askForWhom={hasRole(user, "client") && hasParentRole(user)} />
                )}
              </section>
            )}
            {p.isOwn ? (
              <a href={`/${lang}/settings`} className={cabinet.linkAll}>
                {pm.editOwn} <ArrowIcon className={cabinet.arrow} />
              </a>
            ) : null}
            {isParent && !p.isOwn && p.isPublished ? (
              <div style={{ marginTop: 16 }}>
                <ComplaintButton t={m.complaints} label={m.complaints.reportProfile} target="specialist_profile" targetId={p.id} />
              </div>
            ) : null}
          </aside>
        </div>
      </main>
    </>
  );
}

/** Everything request-specific (id, session, database) is behind Suspense; the shell stays static. */
export function SpecialistProfilePage({ lang, id, searchParams }: { lang: Locale; id: Promise<string>; searchParams: Query }) {
  return (
    <>
      <a className="skip-link" href="#main">
        {getMessages(lang).common.skipToContent}
      </a>
      <Suspense fallback={null}>
        <Body lang={lang} id={id} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
