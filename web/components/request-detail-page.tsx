import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser } from "@/lib/auth/session";
import { getMessages, localeNames, type Locale } from "@/lib/i18n";
import { loadChat } from "@/lib/requests/chat-service";
import { getRequestForUser, sharedChildCard, sharedParentContacts, type SharedChildCard, type SharedParentContacts } from "@/lib/requests/service";
import type { Messages } from "@/lib/i18n";
import { translationEnabled } from "@/lib/translate/provider";
import { listCategories } from "@/lib/search/specialists";
import { requestBadges } from "@/lib/profile/badges-service";
import { AppHeader } from "./app-header";
import { BadgeList } from "./badge-list";
import { DocumentTitle } from "./document-title";
import { ArrowIcon } from "./icons";
import { RequestChat } from "./request-chat";
import { RequestLessons } from "./request-lessons";
import { RequestCard } from "./requests-page";
import cabinet from "./cabinet.module.css";
import chat from "./chat.module.css";
import styles from "./requests.module.css";
import { isClientOrProfessional } from "@/lib/auth/roles";

/**
 * One request with its chat, for its two sides only. Everyone else (other parents and specialists, staff, unknown
 * ids) gets the same 404: moderators read chats through the audited moderation page instead.
 */
async function Body({ lang, id }: { lang: Locale; id: Promise<string> }) {
  const requestId = await id;
  const here = `/${lang}/requests/${requestId}`;
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(here)}`);
  if (!isClientOrProfessional(user)) notFound();
  const request = await getRequestForUser(user.id, requestId);
  if (!request) notFound();

  const m = getMessages(lang);
  const [conversation, categories] = await Promise.all([loadChat(user.id, request.id), listCategories({ includeHidden: true })]);
  const categoryName = (slug: string) => {
    const c = categories.find((x) => x.slug === slug);
    return c ? (c.name[lang] ?? c.name.ru) : slug;
  };
  const isSpecialist = request.side === "specialist";
  // Only for the request's specialist, and only badges their owner chose to show (ADR 0012).
  const badges = isSpecialist ? await requestBadges(user.id, request.id) : null;
  // What the parent passed with the request (their consent, ADR 0005): for the addressed specialist only.
  const [childCard, parentContacts] = isSpecialist ? await Promise.all([sharedChildCard(user.id, request.id), sharedParentContacts(user.id, request.id)]) : [null, null];

  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="requests" />
      <main id="main" className={cabinet.page}>
        <nav aria-label={m.requests.nav}>
          <a href={`/${lang}/requests`} className={styles.back}>
            <ArrowIcon className={styles.backArrow} aria-hidden="true" />
            {m.chat.backToList}
          </a>
        </nav>

        <DocumentTitle prefix={request.counterpartName} />
        <article className={`${styles.item} ${styles.detail}`} aria-labelledby="request-title">
          <RequestCard it={request} lang={lang} m={m} isSpecialist={isSpecialist} categoryName={categoryName} chat={null} detail />
          {parentContacts ? <ParentContactsCard m={m} c={parentContacts} /> : null}
          {childCard ? <ChildCardView m={m} lang={lang} c={childCard} /> : null}
          {!isSpecialist && request.childLabel !== null ? (
            <p className={styles.sharedNote}>{m.requests.shared.sentNote.replace("{name}", request.childLabel || m.parent.children.untitled)}</p>
          ) : null}
          {badges?.self ? <BadgeList m={m.badges} badges={badges.self} title={m.badges.clientTitle} headingLevel={2} /> : null}
          {badges?.children.map((c, i) => (
            <BadgeList key={i} m={m.badges} badges={c.badges} title={m.badges.childShownTitle.replace("{label}", c.label || m.badges.untitledChild)} headingLevel={2} forChild />
          ))}
        </article>

        <RequestLessons lang={lang} m={m} requestId={request.id} status={request.status} side={request.side} userId={user.id} forSelf={request.side === "parent" && request.sentForSelf} />

        {conversation ? (
          <RequestChat
            requestId={request.id}
            viewer={conversation.side}
            counterpartName={request.counterpartName}
            locale={localeNames[lang].numbers}
            initial={{ state: conversation.state, messages: conversation.messages, hasOlder: conversation.hasOlder }}
            t={m.chat}
            uiLang={lang}
            translationEnabled={translationEnabled()}
            complaintT={m.complaints}
          />
        ) : (
          <section id="chat" aria-labelledby="chat-title" className={chat.chat}>
            <h2 id="chat-title" className={chat.title}>
              {m.chat.title}
            </h2>
            <p className={chat.muted}>{m.chat.closedBefore}</p>
          </section>
        )}
      </main>
    </>
  );
}

/** The parent's relation to the child and the contacts they chose to show (none switched on: said so). */
function ParentContactsCard({ m, c }: { m: Messages; c: SharedParentContacts }) {
  const s = m.requests.shared;
  const relation = m.onboarding.parentQ.relations[c.relation as keyof typeof m.onboarding.parentQ.relations] ?? "";
  return (
    <section className={styles.sharedCard} aria-labelledby="shared-parent">
      <h2 id="shared-parent" className={styles.sharedTitle}>
        {s.parentTitle}
      </h2>
      <dl className={styles.facts}>
        {relation ? (
          <div>
            <dt>{s.relation}</dt>
            <dd>{relation}</dd>
          </div>
        ) : null}
        {c.phone ? (
          <div>
            <dt>{s.phone}</dt>
            <dd>
              <a href={`tel:${c.phone}`}>{c.phone}</a>
            </dd>
          </div>
        ) : null}
        {c.email ? (
          <div>
            <dt>{s.email}</dt>
            <dd>
              <a href={`mailto:${c.email}`}>{c.email}</a>
            </dd>
          </div>
        ) : null}
      </dl>
      {!c.phone && !c.email ? <p className={styles.sharedNote}>{s.noContacts}</p> : null}
    </section>
  );
}

/** The child's card as the parent passed it; read live, so later edits by the parent show here too. */
function ChildCardView({ m, lang, c }: { m: Messages; lang: Locale; c: SharedChildCard }) {
  const s = m.requests.shared;
  const ch = m.parent.children;
  const age = Math.max(0, new Date().getUTCFullYear() - c.birthYear);
  const needs = c.needs.map((n) => (n === "other" ? `${ch.needsOptions.other}: ${c.needsOther}` : (ch.needsOptions[n as keyof typeof ch.needsOptions] ?? n)));
  const rows: [string, string][] = [
    [s.age, String(age)],
    [s.city, c.city ? (m.search.cities[c.city as keyof typeof m.search.cities] ?? c.city) : ""],
    [s.interests, c.interests],
    [s.education, c.education],
    [ch.needsShort, needs.join("; ")],
  ];
  return (
    <section className={styles.sharedCard} aria-labelledby="shared-child" lang={lang}>
      <h2 id="shared-child" className={styles.sharedTitle}>
        {s.childTitle.replace("{name}", c.label || ch.untitled)}
      </h2>
      <dl className={styles.facts}>
        {rows
          .filter(([, v]) => v !== "")
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd style={{ whiteSpace: "pre-line" }}>{v}</dd>
            </div>
          ))}
      </dl>
      <p className={styles.sharedNote}>{s.childNote}</p>
    </section>
  );
}

export function RequestDetailPage({ lang, id }: { lang: Locale; id: Promise<string> }) {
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
