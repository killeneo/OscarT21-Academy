import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser } from "@/lib/auth/session";
import { getMessages, localeNames, type Locale } from "@/lib/i18n";
import { loadChat } from "@/lib/requests/chat-service";
import { getRequestForUser } from "@/lib/requests/service";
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
import { isClient } from "@/lib/auth/roles";

/**
 * One request with its chat, for its two sides only. Everyone else (other parents and specialists, staff, unknown
 * ids) gets the same 404: moderators read chats through the audited moderation page instead.
 */
async function Body({ lang, id }: { lang: Locale; id: Promise<string> }) {
  const requestId = await id;
  const here = `/${lang}/requests/${requestId}`;
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(here)}`);
  if (!isClient(user.role) && user.role !== "specialist") notFound();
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

  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} role={user.role} m={m} current="requests" />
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
          {badges?.self ? <BadgeList m={m.badges} badges={badges.self} title={m.badges.clientTitle} headingLevel={2} /> : null}
          {badges?.children.map((c, i) => (
            <BadgeList key={i} m={m.badges} badges={c.badges} title={m.badges.childShownTitle.replace("{label}", c.label || m.badges.untitledChild)} headingLevel={2} forChild />
          ))}
        </article>

        <RequestLessons lang={lang} m={m} requestId={request.id} status={request.status} side={request.side} userId={user.id} forSelf={request.side === "parent" && user.role === "individual"} />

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
