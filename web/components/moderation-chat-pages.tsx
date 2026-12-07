import { isStaff } from "@/lib/auth/roles";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser, type SessionUser } from "@/lib/auth/session";
import { getMessages, localeNames, type Locale } from "@/lib/i18n";
import { STAFF_PAGE_SIZE, staffChatList } from "@/lib/requests/chat-service";
import { isUuid } from "@/lib/requests/validate";
import { AppHeader } from "./app-header";
import { ArrowIcon } from "./icons";
import { ModerationChatView } from "./moderation-chat-view";
import { ModerationSections } from "./moderation-org-pages";
import cabinet from "./cabinet.module.css";
import chat from "./chat.module.css";
import v from "./verification.module.css";

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
type Query = Record<string, string | string[] | undefined>;

/** Moderators and administrators only; everyone else gets the same 404 as for a page that does not exist. */
async function staffOnly(lang: Locale, here: string): Promise<SessionUser> {
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(here)}`);
  if (!isStaff(user)) notFound();
  return user;
}

/** Requests that have a chat. No parent names, phones or texts: opening one needs a reason (audited). */
async function ListBody({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  const q = await searchParams;
  const rawPage = Number(Array.isArray(q.page) ? q.page[0] : q.page);
  const page = Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 1000 ? rawPage : 1;
  const here = `/${lang}/moderation/requests`;
  const user = await staffOnly(lang, here);
  const m = getMessages(lang);
  const t = m.chat.moderation;
  const { rows, total } = await staffChatList(page);
  const pages = Math.max(1, Math.ceil(total / STAFF_PAGE_SIZE));
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium" });
  const dateTime = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium", timeStyle: "short" });

  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="moderation" />
      <main id="main" className={cabinet.page}>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{m.cabinet.eyebrow}</p>
            <h1 className={cabinet.hello}>{t.title}</h1>
            <p className={cabinet.subtitle}>{t.intro}</p>
          </div>
        </header>
        <ModerationSections lang={lang} current="requests" m={m} />
        {rows.length === 0 ? (
          <p className={cabinet.muted}>{t.empty}</p>
        ) : (
          <table className={chat.table}>
            <thead>
              <tr>
                <th scope="col">{m.requests.sentOn}</th>
                <th scope="col">{t.specialist}</th>
                <th scope="col">{t.status}</th>
                <th scope="col">{t.lastAt}</th>
                <th scope="col">
                  <span className="sr-only">{t.open}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{date.format(r.createdAt)}</td>
                  <td>{r.specialistName}</td>
                  <td>{m.requests.statuses[r.status]}</td>
                  <td>
                    {r.lastAt ? dateTime.format(r.lastAt) : "—"}
                    <br />
                    <span className={cabinet.muted}>{fill(t.messages, { n: r.messages })}</span>
                  </td>
                  <td>
                    <a href={`${here}/${r.id}`} aria-label={`${t.open}: ${fill(t.request, { date: date.format(r.createdAt) })}, ${r.specialistName}`}>
                      {t.open}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {pages > 1 ? (
          <nav aria-label={t.pageOf.replace("{page}", String(page)).replace("{pages}", String(pages))} className={v.section}>
            {page > 1 ? (
              <a className={v.link} href={`${here}?page=${page - 1}`}>
                {t.prev}
              </a>
            ) : null}{" "}
            <span>{fill(t.pageOf, { page, pages })}</span>{" "}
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

async function ViewBody({ lang, id, searchParams }: { lang: Locale; id: Promise<string>; searchParams?: Promise<Query> }) {
  const requestId = await id;
  // Opened from a complaint card: the reason is suggested (only a well-formed complaint id is accepted).
  const complaintRaw = searchParams ? (await searchParams).complaint : undefined;
  const complaintId = typeof complaintRaw === "string" && isUuid(complaintRaw) ? complaintRaw.toLowerCase() : null;
  const here = `/${lang}/moderation/requests/${requestId}`;
  const user = await staffOnly(lang, here);
  if (!isUuid(requestId)) notFound();
  const m = getMessages(lang);
  const t = m.chat.moderation;
  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="moderation" />
      <main id="main" className={cabinet.page}>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{t.title}</p>
            <h1 className={cabinet.hello}>{m.chat.title}</h1>
            <p className={cabinet.subtitle}>{t.intro}</p>
          </div>
        </header>
        <ModerationChatView
          requestId={requestId.toLowerCase()}
          locale={localeNames[lang].numbers}
          t={m.chat}
          statuses={m.requests.statuses}
          initialReason={complaintId ? fill(m.complaints.staff.chatReason, { id: complaintId.slice(0, 8) }) : ""}
        />
        <p className={v.section}>
          <a href={`/${lang}/moderation/requests`} className={cabinet.linkAll}>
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

export function ModerationChatListPage({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  return (
    <Shell lang={lang}>
      <ListBody lang={lang} searchParams={searchParams} />
    </Shell>
  );
}

export function ModerationChatPage({ lang, id, searchParams }: { lang: Locale; id: Promise<string>; searchParams?: Promise<Query> }) {
  return (
    <Shell lang={lang}>
      <ViewBody lang={lang} id={id} searchParams={searchParams} />
    </Shell>
  );
}
