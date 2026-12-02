import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser } from "@/lib/auth/session";
import { getMessages, localeNames, type Locale } from "@/lib/i18n";
import { getSeriesForUser } from "@/lib/lessons/service";
import { listCategories } from "@/lib/search/specialists";
import { AppHeader } from "./app-header";
import { ArrowIcon } from "./icons";
import { CancelSeriesButton } from "./lesson-booking";
import { childTitle, seriesTimes } from "./request-lessons";
import cabinet from "./cabinet.module.css";
import styles from "./lessons.module.css";
import requests from "./requests.module.css";
import { isClient } from "@/lib/auth/roles";

/**
 * One lesson series. For the specialist it is the student card: only what the parent chose to share (the label,
 * birth year, help directions) plus the lesson plan; never names, phones of the child, diagnoses or documents. For the
 * parent it is the lesson plan with the specialist. Anyone else gets 404.
 */
async function Body({ lang, id }: { lang: Locale; id: Promise<string> }) {
  const seriesId = await id;
  const here = `/${lang}/lessons/${seriesId}`;
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(here)}`);
  if (!isClient(user.role) && user.role !== "specialist") notFound();
  const s = await getSeriesForUser(user.id, seriesId);
  if (!s) notFound();

  const m = getMessages(lang);
  const l = m.lessons;
  const categories = await listCategories({ includeHidden: true });
  const categoryName = (slug: string) => {
    const c = categories.find((x) => x.slug === slug);
    return c ? (c.name[lang] ?? c.name.ru) : slug;
  };
  const isSpecialist = s.side === "specialist";
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "long" });
  const errors = { ...m.parent.errors, ...l.errors } as Record<string, string>;

  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} role={user.role} m={m} current={isSpecialist ? "home" : "search"} />
      <main id="main" className={cabinet.page}>
        <nav aria-label={l.title}>
          <a href={`/${lang}`} className={requests.back}>
            <ArrowIcon className={requests.backArrow} aria-hidden="true" />
            {l.backHome}
          </a>
        </nav>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{isSpecialist ? l.studentCard : l.title}</p>
            <h1 className={cabinet.hello}>
              {isSpecialist ? childTitle(s, l) : s.specialistName}
              {s.status === "cancelled" ? <span className={styles.badge}>{l.cancelled}</span> : null}
            </h1>
          </div>
        </header>

        <section className={cabinet.card} aria-labelledby="series-facts">
          <h2 id="series-facts" className={cabinet.cardTitle}>
            {l.planTitle}
          </h2>
          <dl className={styles.facts}>
            {!isSpecialist ? (
              <div>
                <dt>{s.forSelf ? l.learner : l.child}</dt>
                <dd>{childTitle(s, l, m.parent.children.untitled)}</dd>
              </div>
            ) : null}
            {s.child && s.child.directions.length > 0 ? (
              <div>
                <dt>{l.directions}</dt>
                <dd>{s.child.directions.map(categoryName).join(", ")}</dd>
              </div>
            ) : null}
            <div>
              <dt>{l.requestDirection}</dt>
              <dd>{categoryName(s.helpDirection)}</dd>
            </div>
            {s.subject ? (
              <div>
                <dt>{l.subject}</dt>
                <dd>{s.subject}</dd>
              </div>
            ) : null}
            <div>
              <dt>{l.schedule}</dt>
              <dd>{seriesTimes(s, m.parent.availability)}</dd>
            </div>
            {isSpecialist && s.parentName ? (
              <div>
                <dt>{l.parentContact}</dt>
                <dd>{s.parentName}</dd>
              </div>
            ) : null}
            <div>
              <dt>{l.since}</dt>
              <dd>{date.format(s.createdAt)}</dd>
            </div>
            {s.cancelledAt ? (
              <div>
                <dt>{l.cancelledOn}</dt>
                <dd>{date.format(s.cancelledAt)}</dd>
              </div>
            ) : null}
          </dl>
          {isSpecialist ? <p className={styles.muted}>{l.privacyNote}</p> : null}
          <div className={requests.buttons} style={{ marginTop: 16 }}>
            <a className={requests.secondary} href={`/${lang}/requests/${s.requestId}#chat`}>
              {l.chatLink}
            </a>
            <a className={requests.secondary} href={`/${lang}/diary/${s.id}`}>
              {m.diary.open}
            </a>
            {s.status === "active" ? <CancelSeriesButton seriesId={s.id} m={l} errors={errors} /> : null}
          </div>
        </section>
      </main>
    </>
  );
}

export function LessonSeriesPage({ lang, id }: { lang: Locale; id: Promise<string> }) {
  return (
    <>
      <a className="skip-link" href="#main">
        {getMessages(lang).common.skipToContent}
      </a>
      <Suspense fallback={null}>
        <Body lang={lang} id={id} />
      </Suspense>
    </>
  );
}
