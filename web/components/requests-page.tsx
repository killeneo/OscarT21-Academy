import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser } from "@/lib/auth/session";
import { getMessages, localeNames, type Locale, type Messages } from "@/lib/i18n";
import { requestsWithChat, unreadByRequest } from "@/lib/requests/chat-service";
import { listForParent, listForSpecialist, type RequestRow } from "@/lib/requests/service";
import { availableActions, type RequestStatus } from "@/lib/requests/state";
import { listCategories } from "@/lib/search/specialists";
import { AppHeader } from "./app-header";
import { ArrowIcon } from "./icons";
import { RequestActions } from "./request-actions";
import cabinet from "./cabinet.module.css";
import styles from "./requests.module.css";
import { isClient, isProfessional } from "@/lib/auth/roles";

const STOPPED: RequestStatus[] = ["declined", "cancelled", "refund"];
const DONE: RequestStatus[] = ["completed", "paid"];

/** Requests of the signed-in parent (sent) or specialist (received). Only the user's own, chosen by the session. */
async function Body({ lang }: { lang: Locale }) {
  const m = getMessages(lang);
  const r = m.requests;
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(`/${lang}/requests`)}`);

  const isParent = isClient(user);
  const isSpecialist = isProfessional(user);
  const [items, categories] =
    isParent || isSpecialist
      ? await Promise.all([isParent ? listForParent(user.id) : listForSpecialist(user.id), listCategories({ includeHidden: true })])
      : [[], []];
  const ids = items.map((it) => it.id);
  const [withChat, unread] = await Promise.all([requestsWithChat(ids), unreadByRequest(user.id, ids)]);
  const categoryName = (slug: string) => categories.find((c) => c.slug === slug)?.name[lang] ?? categories.find((c) => c.slug === slug)?.name.ru ?? slug;

  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="requests" />
      <main id="main" className={cabinet.page}>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{m.cabinet.eyebrow}</p>
            <h1 className={cabinet.hello}>{isSpecialist ? r.specialistTitle : r.parentTitle}</h1>
            <p className={cabinet.subtitle}>{isSpecialist ? r.specialistSubtitle : isParent ? r.parentSubtitle : r.noAccess}</p>
          </div>
        </header>

        {!isParent && !isSpecialist ? null : items.length === 0 ? (
          <div className={styles.empty}>
            <p className={cabinet.muted}>{isSpecialist ? r.emptySpecialist : r.emptyParent}</p>
            {isParent ? (
              <p style={{ marginTop: 12 }}>
                <a href={`/${lang}`} className={cabinet.linkAll}>
                  {r.findSpecialist} <ArrowIcon className={cabinet.arrow} />
                </a>
              </p>
            ) : null}
          </div>
        ) : (
          <ul className={styles.list}>
            {items.map((it) => (
              <li key={it.id} className={styles.item}>
                <RequestCard
                  it={it}
                  lang={lang}
                  m={m}
                  isSpecialist={isSpecialist}
                  categoryName={categoryName}
                  chat={withChat.has(it.id) ? { unread: unread.get(it.id) ?? 0 } : null}
                />
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  );
}

type CardProps = {
  it: RequestRow;
  lang: Locale;
  m: Messages;
  isSpecialist: boolean;
  categoryName: (slug: string) => string;
  /** Link to the request page with its chat; null when the request has no chat (never accepted). */
  chat: { unread: number } | null;
  /** On the request's own page the name is the heading and there is no link back to itself. */
  detail?: boolean;
};

/** One request: who, status, the form fields, the actions. Used by the list and by the request's own page. */
export function RequestCard({ it, lang, m, isSpecialist, categoryName, chat, detail = false }: CardProps) {
  const r = m.requests;
  const isParent = !isSpecialist;
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium" });
  const actor = isSpecialist ? "specialist" : "parent";
  // "Mark completed" is not offered in the cabinet (product decision 2026-11-29); the server still accepts it.
  const actions = availableActions(actor, it.status).filter((a) => a !== "complete");
  const statusClass = `${styles.status} ${STOPPED.includes(it.status) ? styles.statusStop : DONE.includes(it.status) ? styles.statusDone : ""}`;
  const name = isParent ? (
    <a href={`/${lang}/specialists/${it.specialistId}?${new URLSearchParams({ back: `/${lang}/requests/${it.id}` })}`}>{it.counterpartName}</a>
  ) : (
    it.counterpartName
  );
  return (
    <>
      {detail ? (
        // On the request's own page the card is the page: the name is its heading, shown once.
        <div className={styles.detailHead}>
          <div>
            <p className={styles.detailEyebrow}>{isSpecialist ? (it.forSelf ? r.fromIndividual : r.fromParent) : r.toSpecialist}</p>
            <h1 id="request-title" className={styles.detailName}>
              {name}
            </h1>
          </div>
          <p className={statusClass}>{r.statuses[it.status]}</p>
        </div>
      ) : (
        <div className={styles.head}>
          <p className={styles.who}>
            <span className="sr-only">{isSpecialist ? (it.forSelf ? r.fromIndividual : r.fromParent) : r.toSpecialist}: </span>
            {isParent ? (
              <a href={`/${lang}/specialists/${it.specialistId}?${new URLSearchParams({ back: `/${lang}/requests` })}`}>{it.counterpartName}</a>
            ) : (
              it.counterpartName
            )}
          </p>
          <p className={statusClass}>{r.statuses[it.status]}</p>
        </div>
      )}
      <dl className={`${styles.facts} ${detail ? styles.detailFacts : ""}`}>
        <div>
          <dt>{r.sentOn}</dt>
          <dd>{date.format(it.createdAt)}</dd>
        </div>
        <div>
          <dt>{r.direction}</dt>
          <dd>{categoryName(it.helpDirection)}</dd>
        </div>
        {isSpecialist ? (
          // Who the help is for: a neutral label only (ADR 0011), never the person's needs.
          <div>
            <dt>{r.forWhom}</dt>
            <dd>{it.forSelf ? r.forSelfValue : r.forChildValue}</dd>
          </div>
        ) : null}
        <div>
          <dt>{r.format}</dt>
          <dd>{r.formats[it.preferredFormat]}</dd>
        </div>
        {it.contactTime ? (
          <div>
            <dt>{r.contactTime}</dt>
            <dd>{it.contactTime}</dd>
          </div>
        ) : null}
        {isSpecialist && it.contactPhone ? (
          <div>
            <dt>{r.phone}</dt>
            <dd>
              <a href={`tel:${it.contactPhone}`}>{it.contactPhone}</a>
            </dd>
          </div>
        ) : null}
        {it.comment ? (
          <div>
            <dt>{r.comment}</dt>
            <dd>{it.comment}</dd>
          </div>
        ) : null}
        {it.status === "declined" && it.declineReason ? (
          <div>
            <dt>{r.declineReason}</dt>
            <dd>{it.declineReason}</dd>
          </div>
        ) : null}
      </dl>
      {detail && actions.length > 0 ? (
        <div className={styles.detailActions}>
          <RequestActions requestId={it.id} actions={actions} m={r} />
        </div>
      ) : (
        <RequestActions requestId={it.id} actions={actions} m={r} />
      )}
      {chat && !detail ? (
        <p className={styles.chatLink}>
          {/* The name keeps the links apart in a screen reader's list of links: every card has one. */}
          <a
            href={`/${lang}/requests/${it.id}#chat`}
            aria-label={`${chat.unread > 0 ? m.chat.openChatUnread.replace("{n}", String(chat.unread)) : m.chat.openChat} — ${it.counterpartName}`}
          >
            {m.chat.openChat}
            {chat.unread > 0 ? (
              <span className={styles.unread} aria-hidden="true">
                {chat.unread}
              </span>
            ) : null}
          </a>
        </p>
      ) : null}
    </>
  );
}

export function RequestsPage({ lang }: { lang: Locale }) {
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
