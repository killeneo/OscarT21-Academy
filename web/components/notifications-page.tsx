import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser } from "@/lib/auth/session";
import { getMessages, localeNames, type Locale } from "@/lib/i18n";
import { notificationPath, NOTIFICATIONS_PAGE_SIZE } from "@/lib/notifications/kinds";
import { listNotifications } from "@/lib/notifications/service";
import { AppHeader } from "./app-header";
import { MarkAllRead, NotificationLink } from "./notification-forms";
import cabinet from "./cabinet.module.css";
import requests from "./requests.module.css";
import v from "./verification.module.css";

type Query = Record<string, string | string[] | undefined>;
const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

/** The session user's own notifications, newest first. Texts come from translations; no personal data is stored. */
async function Body({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  const raw = Number((await searchParams).page);
  const page = Number.isInteger(raw) && raw >= 1 && raw <= 1000 ? raw : 1;
  const here = `/${lang}/notifications`;
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(here)}`);

  const m = getMessages(lang);
  const t = m.notifications;
  const { rows, total } = await listNotifications(user.id, page);
  const pages = Math.max(1, Math.ceil(total / NOTIFICATIONS_PAGE_SIZE));
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium", timeStyle: "short" });
  const statusText = (kind: string, status: string | null) =>
    !status
      ? ""
      : kind === "verification_decision"
        ? (m.onboarding.statuses[status as keyof typeof m.onboarding.statuses] ?? status)
        : kind === "document_decision"
          ? (m.verification.review.statuses[status as keyof typeof m.verification.review.statuses] ?? status)
        : kind === "organization_decision"
          ? (m.organizations.statuses[status as keyof typeof m.organizations.statuses] ?? status)
          : kind === "complaint_decision"
            ? (m.complaints.statuses[status as keyof typeof m.complaints.statuses] ?? status)
            : (m.requests.statuses[status as keyof typeof m.requests.statuses] ?? status);

  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="notifications" />
      <main id="main" className={cabinet.page}>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{m.cabinet.eyebrow}</p>
            <h1 className={cabinet.hello}>{t.title}</h1>
            <p className={cabinet.subtitle}>{t.subtitle}</p>
          </div>
        </header>

        {rows.length === 0 ? (
          <p className={`${cabinet.muted} ${v.section}`}>{t.empty}</p>
        ) : (
          <>
            <div className={v.section}>
              <MarkAllRead m={t} hasUnread={rows.some((r) => !r.read)} />
            </div>
            <ul className={requests.list}>
              {rows.map((r) => (
                <li key={r.id} className={requests.item} style={r.read ? undefined : { borderColor: "var(--emerald)", borderWidth: 2 }}>
                  <div className={requests.head}>
                    <p className={requests.who}>{fill(t.kinds[r.kind], { status: statusText(r.kind, r.status) })}</p>
                    {r.read ? null : <p className={requests.status}>{t.newBadge}</p>}
                  </div>
                  <p className={v.hint} style={{ marginTop: 6 }}>
                    <time dateTime={r.createdAt.toISOString()}>{date.format(r.createdAt)}</time>
                  </p>
                  <div className={requests.actions}>
                    <NotificationLink id={r.id} href={notificationPath(r.kind, lang, r.entityId)} label={t.open} unread={!r.read} />
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        {pages > 1 ? (
          <nav aria-label={t.pagesLabel} className={v.pager}>
            {page > 1 ? (
              <a className={v.link} href={page - 1 > 1 ? `${here}?page=${page - 1}` : here}>
                {t.prev}
              </a>
            ) : null}
            <span>{fill(t.pageOf, { page, pages })}</span>
            {page < pages ? (
              <a className={v.link} href={`${here}?page=${page + 1}`}>
                {t.next}
              </a>
            ) : null}
          </nav>
        ) : null}
      </main>
    </>
  );
}

export function NotificationsPage({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  return (
    <>
      <a className="skip-link" href="#main">
        {getMessages(lang).common.skipToContent}
      </a>
      <Suspense fallback={null}>
        <Body lang={lang} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
