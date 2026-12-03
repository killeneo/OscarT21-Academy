import { notFound, redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { getSessionUser, type SessionUser } from "@/lib/auth/session";
import { loadDiary } from "@/lib/diary/service";
import { getMessages, localeNames, type Locale, type Messages } from "@/lib/i18n";
import { listAllSeries, type SeriesRow } from "@/lib/lessons/service";
import { AppHeader } from "../app-header";
import { ArrowIcon } from "../icons";
import { childTitle, seriesTimes } from "../request-lessons";
import { DiaryEntryForm, DiaryEntryTools } from "./diary-form";
import cabinet from "../cabinet.module.css";
import requests from "../requests.module.css";
import styles from "./diary.module.css";
import { isClient } from "@/lib/auth/roles";

// Lesson diary, test version (ADR 0008). Isolated in components/diary and lib/diary so it can move to its own
// subdomain later. Parents and specialists only; every page checks the session and the series ownership.

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

async function requireUser(lang: Locale, here: string): Promise<SessionUser> {
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(here)}`);
  if (!isClient(user.role) && user.role !== "specialist") notFound();
  return user;
}

function Beta({ m }: { m: Messages["diary"] }) {
  return (
    <p className={styles.beta} role="note">
      <strong>{m.betaTitle}.</strong> {m.betaText}
    </p>
  );
}

function seriesLabel(s: SeriesRow, m: Messages): string {
  return s.side === "specialist" ? childTitle(s, m.lessons) : `${s.forSelf ? m.lessons.forSelf : s.child ? s.child.label || m.parent.children.untitled : m.lessons.childRemoved} · ${s.specialistName}`;
}

async function IndexBody({ lang }: { lang: Locale }) {
  const user = await requireUser(lang, `/${lang}/diary`);
  const m = getMessages(lang);
  const d = m.diary;
  const series = await listAllSeries(user.id);
  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} role={user.role} m={m} current="diary" />
      <main id="main" className={cabinet.page}>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{m.cabinet.eyebrow}</p>
            <h1 className={cabinet.hello}>
              {d.title}{" "}
              <span className={styles.betaTag}>{d.betaTag}</span>
            </h1>
            <p className={cabinet.subtitle}>{user.role === "specialist" ? d.subtitleSpecialist : d.subtitleParent}</p>
          </div>
        </header>
        <Beta m={d} />
        <section aria-labelledby="diary-series">
          <h2 id="diary-series" className={cabinet.cardTitle}>
            {d.seriesTitle}
          </h2>
          {series.length === 0 ? (
            <p className={cabinet.muted} style={{ marginTop: 12 }}>
              {d.empty}
            </p>
          ) : (
            <ul className={styles.list}>
              {series.map((s) => (
                <li key={s.id} className={styles.entry}>
                  <h3 className={styles.entryTitle}>
                    <a href={`/${lang}/diary/${s.id}`}>{seriesLabel(s, m)}</a>
                    {s.status === "cancelled" ? <span className={styles.betaTag}>{m.lessons.cancelled}</span> : null}
                  </h3>
                  <p className={cabinet.muted}>{seriesTimes(s, m.parent.availability)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}

async function SeriesBody({ lang, id }: { lang: Locale; id: Promise<string> }) {
  const seriesId = await id;
  const user = await requireUser(lang, `/${lang}/diary/${seriesId}`);
  const data = await loadDiary(user.id, seriesId);
  if (!data) notFound();
  const m = getMessages(lang);
  const d = m.diary;
  const { series, entries } = data;
  const canWrite = series.side === "specialist" && series.status === "active";
  const today = new Date().toISOString().slice(0, 10);
  const dateFmt = new Intl.DateTimeFormat(localeNames[lang].numbers, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const label = seriesLabel(series, m);

  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} role={user.role} m={m} current="diary" />
      <main id="main" className={cabinet.page}>
        <nav aria-label={d.title}>
          <a href={`/${lang}/diary`} className={requests.back}>
            <ArrowIcon className={requests.backArrow} aria-hidden="true" />
            {d.back}
          </a>
        </nav>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>
              {d.title}{" "}
              <span className={styles.betaTag}>{d.betaTag}</span>
            </p>
            <h1 className={cabinet.hello}>{label}</h1>
            <p className={cabinet.subtitle}>{seriesTimes(series, m.parent.availability)}</p>
          </div>
        </header>
        <Beta m={d} />
        {series.status === "cancelled" ? <p className={cabinet.muted}>{d.readOnly}</p> : null}
        {canWrite ? <DiaryEntryForm m={d} seriesId={series.id} today={today} /> : null}

        <section aria-labelledby="diary-entries" style={{ marginTop: 24 }}>
          <h2 id="diary-entries" className={cabinet.cardTitle}>
            {d.entriesTitle}
          </h2>
          {entries.length === 0 ? (
            <p className={cabinet.muted} style={{ marginTop: 12 }}>
              {series.side === "specialist" ? d.noEntriesSpecialist : d.noEntriesParent}
            </p>
          ) : (
            <ol className={styles.list}>
              {entries.map((e) => {
                const date = dateFmt.format(new Date(`${e.lessonDate}T00:00:00Z`));
                return (
                  <li key={e.id} className={styles.entry}>
                    <article aria-labelledby={`entry-${e.id}`}>
                      <h3 id={`entry-${e.id}`} className={styles.entryTitle}>
                        {e.topic}
                        <span className={styles.date}>{date}</span>
                      </h3>
                      <dl className={styles.facts}>
                        {e.homework ? (
                          <div>
                            <dt>{d.homework}</dt>
                            <dd>{e.homework}</dd>
                          </div>
                        ) : null}
                        <div>
                          <dt>{d.grade}</dt>
                          <dd>{e.grade === null ? d.noGrade : fill(d.gradeValue, { n: e.grade })}</dd>
                        </div>
                        {e.comment ? (
                          <div>
                            <dt>{d.comment}</dt>
                            <dd>{e.comment}</dd>
                          </div>
                        ) : null}
                      </dl>
                      {canWrite ? <DiaryEntryTools m={d} seriesId={series.id} entry={e} today={today} label={`${e.topic}, ${date}`} /> : null}
                    </article>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </main>
    </>
  );
}

function Shell({ lang, children }: { lang: Locale; children: ReactNode }) {
  return (
    <>
      <a className="skip-link" href="#main">
        {getMessages(lang).common.skipToContent}
      </a>
      <Suspense fallback={null}>{children}</Suspense>
    </>
  );
}

export function DiaryIndexPage({ lang }: { lang: Locale }) {
  return (
    <Shell lang={lang}>
      <IndexBody lang={lang} />
    </Shell>
  );
}

export function DiarySeriesPage({ lang, id }: { lang: Locale; id: Promise<string> }) {
  return (
    <Shell lang={lang}>
      <SeriesBody lang={lang} id={id} />
    </Shell>
  );
}
