import { isStaff } from "@/lib/auth/roles";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { SessionUser } from "@/lib/auth/session";
import { getSessionUser } from "@/lib/auth/session";
import { getMessages, localeNames, type Locale, type Messages } from "@/lib/i18n";
import { listCategories } from "@/lib/search/specialists";
import { downloadUrl } from "@/lib/verification/download-token";
import { moderationCase, moderationQueue, QUEUE_PAGE_SIZE, QUEUE_STATUSES, type ModerationCase, type QueueStatus } from "@/lib/verification/service";
import { moderationActions } from "@/lib/verification/state";
import { AppHeader } from "./app-header";
import { ArrowIcon } from "./icons";
import { ModerationDecision } from "./moderation-decision";
import { ModerationPhoto } from "./moderation-photo";
import { ModerationSections } from "./moderation-org-pages";
import { CheckList, DocumentList } from "./verification-parts";
import cabinet from "./cabinet.module.css";
import requests from "./requests.module.css";
import v from "./verification.module.css";

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

/**
 * Server-side gate for every moderation page: signed-out visitors go to log in; everyone who is not a moderator or
 * administrator gets the same 404 as for a page that does not exist.
 */
export async function staffOnly(lang: Locale, here: string): Promise<SessionUser> {
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(here)}`);
  if (!isStaff(user)) notFound();
  return user;
}

type Query = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function QueueBody({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  const query = await searchParams;
  const rawStatus = first(query.status);
  const status: QueueStatus = (QUEUE_STATUSES as readonly string[]).includes(rawStatus ?? "") ? (rawStatus as QueueStatus) : "awaiting_moderation";
  const rawPage = Number(first(query.page));
  const page = Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 1000 ? rawPage : 1;
  const here = `/${lang}/moderation`;
  const user = await staffOnly(lang, here);

  const m = getMessages(lang);
  const t = m.moderation;
  const [{ rows, total }, categories] = await Promise.all([moderationQueue(status, page), listCategories({ includeHidden: true })]);
  const pages = Math.max(1, Math.ceil(total / QUEUE_PAGE_SIZE));
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium" });
  const categoryName = (slug: string) => {
    const c = categories.find((x) => x.slug === slug);
    return c ? (c.name[lang] ?? c.name.ru) : slug;
  };
  const link = (s: QueueStatus, p = 1) => `${here}?${new URLSearchParams({ status: s, ...(p > 1 ? { page: String(p) } : {}) })}`;

  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="moderation" />
      <main id="main" className={cabinet.page}>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{m.cabinet.eyebrow}</p>
            <h1 className={cabinet.hello}>{t.title}</h1>
            <p className={cabinet.subtitle}>{t.subtitle}</p>
          </div>
        </header>

        <ModerationSections lang={lang} current="specialists" m={m} />
        <nav aria-label={t.tabsLabel}>
          <ul className={v.tabs}>
            {QUEUE_STATUSES.map((s) => (
              <li key={s}>
                <a href={link(s)} className={v.tab} aria-current={s === status ? "page" : undefined}>
                  {m.onboarding.statuses[s]}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        {rows.length === 0 ? (
          <p className={`${cabinet.muted} ${v.section}`}>{t.empty}</p>
        ) : (
          <ul className={requests.list}>
            {rows.map((r) => (
              <li key={r.id} className={requests.item}>
                <div className={requests.head}>
                  <p className={requests.who}>
                    <a href={`${here}/${r.id}`} aria-label={fill(t.open, { name: r.displayName })}>
                      {r.displayName}
                    </a>
                  </p>
                  <p className={requests.status}>{m.onboarding.statuses[r.status]}</p>
                </div>
                <dl className={requests.facts}>
                  <div>
                    <dt>{t.fields.category}</dt>
                    <dd>{categoryName(r.category)}</dd>
                  </div>
                  <div>
                    <dt>{t.fields.city}</dt>
                    <dd>{m.search.cities[r.city as keyof typeof m.search.cities] ?? r.city}</dd>
                  </div>
                  <div>
                    <dt>{t.since}</dt>
                    <dd>{date.format(r.since)}</dd>
                  </div>
                  <div>
                    <dt>{t.documents}</dt>
                    <dd>{r.documents}</dd>
                  </div>
                  <div>
                    <dt>{t.warnings}</dt>
                    <dd>{r.warnings}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        )}

        {pages > 1 ? (
          <nav aria-label={t.pagesLabel} className={v.pager}>
            {page > 1 ? (
              <a className={v.link} href={link(status, page - 1)}>
                {t.prev}
              </a>
            ) : null}
            <span>{fill(t.pageOf, { page, pages })}</span>
            {page < pages ? (
              <a className={v.link} href={link(status, page + 1)}>
                {t.next}
              </a>
            ) : null}
          </nav>
        ) : null}
      </main>
    </>
  );
}

/** The profile and questionnaire a moderator sees next to a decision (profile case and document ticket). */
export function profileFacts(c: ModerationCase, lang: Locale, m: Messages, categories: Awaited<ReturnType<typeof listCategories>>): [string, string][] {
  const t = m.moderation;
  const p = c.profile;
  const cat = categories.find((x) => x.slug === p.category);
  return [
    [t.fields.displayName, p.displayName],
    [t.fields.category, cat ? (cat.name[lang] ?? cat.name.ru) : p.category],
    [t.fields.city, m.search.cities[p.city as keyof typeof m.search.cities] ?? p.city],
    [t.fields.experience, String(p.experienceYears)],
    [t.fields.education, p.education],
    [t.fields.workplace, p.workplace],
    [t.fields.qualification, p.qualification],
    [t.fields.headline, p.headline],
    [t.fields.bio, p.bio],
    [m.profile.details.skills, p.skills],
    [m.profile.details.interests, p.interests],
    [m.profile.details.birthYear, p.birthYear === null ? "" : String(p.birthYear)],
    [m.onboarding.gender.legend, p.gender === "male" || p.gender === "female" ? m.onboarding.gender[p.gender] : ""],
  ];
}

async function CaseBody({ lang, id: idPromise }: { lang: Locale; id: Promise<string> }) {
  const id = await idPromise;
  const here = `/${lang}/moderation/${encodeURIComponent(id)}`;
  const user = await staffOnly(lang, here);
  const c = await moderationCase(id);
  // Nobody decides on their own profile: it looks like an unknown one.
  if (!c || c.profile.ownerId === user.id) notFound();

  const m = getMessages(lang);
  const t = m.moderation;
  const categories = await listCategories({ includeHidden: true });
  const numbers = localeNames[lang].numbers;
  const date = new Intl.DateTimeFormat(numbers, { dateStyle: "medium", timeStyle: "short" });
  const p = c.profile;
  const fields = profileFacts(c, lang, m, categories);
  // Staff download through short-lived links signed for this moderator (ADR 0015).
  const urls = Object.fromEntries(c.documents.map((d) => [d.id, downloadUrl(d.id, user.id)]));

  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="moderation" />
      <main id="main" className={cabinet.page}>
        <p style={{ marginBottom: 20 }}>
          <a href={`/${lang}/moderation?${new URLSearchParams({ status: (QUEUE_STATUSES as readonly string[]).includes(p.status) ? p.status : "awaiting_moderation" })}`} className={cabinet.linkAll} style={{ marginTop: 0 }}>
            {t.back}
          </a>
        </p>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{t.title}</p>
            <h1 className={cabinet.hello}>{p.displayName}</h1>
            <p className={cabinet.subtitle}>
              {m.onboarding.statuses[p.status]}
              {p.isDemo ? <span className={v.badge} style={{ marginLeft: 8 }}>{t.demo}</span> : null}
            </p>
          </div>
        </header>

        <div className={`${v.two} ${v.section}`}>
          <div className={v.stack} style={{ marginTop: 0 }}>
            <section className={cabinet.card} aria-labelledby="mod-profile">
              <h2 id="mod-profile" className={cabinet.cardTitle}>
                {t.profileTitle}
              </h2>
              <dl className={`${v.facts} ${v.section}`}>
                {fields.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value || m.verification.notFilled}</dd>
                  </div>
                ))}
              </dl>
            </section>

            {p.hasPhoto || p.hasPendingPhoto ? (
              <section className={cabinet.card} aria-labelledby="mod-photo">
                <h2 id="mod-photo" className={cabinet.cardTitle}>
                  {t.photo.title}
                </h2>
                <ModerationPhoto profileId={p.id} hasPhoto={p.hasPhoto} hasPending={p.hasPendingPhoto} m={t.photo} />
              </section>
            ) : null}

            <section className={cabinet.card} aria-labelledby="mod-docs">
              <h2 id="mod-docs" className={cabinet.cardTitle}>
                {t.docsTitle}
              </h2>
              <p className={v.intro}>{t.docsNote}</p>
              {c.documents.length === 0 ? <p className={v.intro}>{t.docsEmpty}</p> : <DocumentList docs={c.documents} m={m.verification} numbers={numbers} canDelete={false} review urls={urls} />}
            </section>
          </div>

          <div className={v.stack} style={{ marginTop: 0 }}>
            <section className={cabinet.card} aria-labelledby="mod-decision">
              <h2 id="mod-decision" className={cabinet.cardTitle}>
                {t.decisionTitle}
              </h2>
              <div className={v.section}>
                <ModerationDecision profileId={p.id} actions={moderationActions(p.status)} m={t} />
              </div>
            </section>

            <section className={cabinet.card} aria-labelledby="mod-report">
              <h2 id="mod-report" className={cabinet.cardTitle}>
                {t.reportTitle}
              </h2>
              <div className={v.section}>{c.report ? <CheckList report={c.report} m={m.verification} /> : <p className={v.intro}>{t.reportNone}</p>}</div>
            </section>

            <section className={cabinet.card} aria-labelledby="mod-history">
              <h2 id="mod-history" className={cabinet.cardTitle}>
                {t.historyTitle}
              </h2>
              {c.history.length === 0 ? (
                <p className={v.intro}>{t.historyEmpty}</p>
              ) : (
                <ol className={`${v.history} ${v.section}`}>
                  {[...c.history].reverse().map((h) => (
                    <li key={h.id}>
                      <time dateTime={h.createdAt.toISOString()}>{date.format(h.createdAt)}</time> · <span className={v.who}>{t.actors[h.actor]}</span>
                      <p>
                        {h.fromStatus ? `${m.onboarding.statuses[h.fromStatus]} → ` : ""}
                        {m.onboarding.statuses[h.toStatus]}
                      </p>
                      {h.reason ? <p>{h.reason}</p> : null}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        </div>
        <p className={v.section}>
          <a href={`/${lang}/moderation`} className={cabinet.linkAll}>
            {t.back} <ArrowIcon className={cabinet.arrow} />
          </a>
        </p>
      </main>
    </>
  );
}

function Shell({ lang, children }: { lang: Locale; children: React.ReactNode }) {
  return (
    <>
      <a className="skip-link" href="#main">
        {getMessages(lang).common.skipToContent}
      </a>
      <Suspense fallback={null}>{children}</Suspense>
    </>
  );
}

export function ModerationQueuePage({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  return (
    <Shell lang={lang}>
      <QueueBody lang={lang} searchParams={searchParams} />
    </Shell>
  );
}

export function ModerationCasePage({ lang, id }: { lang: Locale; id: Promise<string> }) {
  return (
    <Shell lang={lang}>
      <CaseBody lang={lang} id={id} />
    </Shell>
  );
}
