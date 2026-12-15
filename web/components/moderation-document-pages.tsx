// Document tickets for moderators (ADR 0015): the queue and one ticket. Server components; staff only.
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getMessages, localeNames, type Locale } from "@/lib/i18n";
import { listCategories } from "@/lib/search/specialists";
import { DOCUMENT_REVIEW_STATUSES, documentReviewActions, type DocumentReviewStatus } from "@/lib/verification/document-review";
import { downloadUrl } from "@/lib/verification/download-token";
import { documentQueue, documentTicket, TICKET_PAGE_SIZE } from "@/lib/verification/service";
import { AppHeader } from "./app-header";
import { ModerationDecision } from "./moderation-decision";
import { ModerationSections } from "./moderation-org-pages";
import { profileFacts, staffOnly } from "./moderation-pages";
import cabinet from "./cabinet.module.css";
import requests from "./requests.module.css";
import v from "./verification.module.css";

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

type Query = Record<string, string | string[] | undefined>;
const first = (x: string | string[] | undefined) => (Array.isArray(x) ? x[0] : x);

async function QueueBody({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  const query = await searchParams;
  const raw = first(query.status);
  const status: DocumentReviewStatus = (DOCUMENT_REVIEW_STATUSES as readonly string[]).includes(raw ?? "") ? (raw as DocumentReviewStatus) : "pending";
  const rawPage = Number(first(query.page));
  const page = Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 1000 ? rawPage : 1;
  const here = `/${lang}/moderation/documents`;
  const user = await staffOnly(lang, here);

  const m = getMessages(lang);
  const t = m.moderation.tickets;
  const statuses = m.verification.review.statuses;
  const [{ rows, total }, categories] = await Promise.all([documentQueue(user, status, page), listCategories({ includeHidden: true })]);
  const pages = Math.max(1, Math.ceil(total / TICKET_PAGE_SIZE));
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium" });
  const categoryName = (slug: string) => {
    const c = categories.find((x) => x.slug === slug);
    return c ? (c.name[lang] ?? c.name.ru) : slug;
  };
  const link = (s: DocumentReviewStatus, p = 1) => `${here}?${new URLSearchParams({ status: s, ...(p > 1 ? { page: String(p) } : {}) })}`;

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

        <ModerationSections lang={lang} current="documents" m={m} />
        <nav aria-label={m.moderation.tabsLabel}>
          <ul className={v.tabs}>
            {DOCUMENT_REVIEW_STATUSES.map((s) => (
              <li key={s}>
                <a href={link(s)} className={v.tab} aria-current={s === status ? "page" : undefined}>
                  {statuses[s]}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <h2 className={`${cabinet.cardTitle} ${v.section}`}>{fill(t.listTitle, { status: statuses[status], count: total })}</h2>
        {rows.length === 0 ? (
          <p className={cabinet.muted}>{t.empty}</p>
        ) : (
          <ul className={requests.list}>
            {rows.map((r) => (
              <li key={r.id} className={requests.item}>
                <div className={requests.head}>
                  <p className={requests.who}>{r.displayName}</p>
                  <p className={requests.status}>{statuses[r.reviewStatus]}</p>
                </div>
                <dl className={requests.facts}>
                  <div>
                    <dt>{t.kind}</dt>
                    <dd>{m.verification.kinds[r.kind]}</dd>
                  </div>
                  <div>
                    <dt>{m.moderation.fields.category}</dt>
                    <dd>{categoryName(r.category)}</dd>
                  </div>
                  <div>
                    <dt>{t.uploaded}</dt>
                    <dd>{date.format(r.uploadedAt)}</dd>
                  </div>
                  {r.reviewedAt ? (
                    <div>
                      <dt>{t.reviewed}</dt>
                      <dd>{date.format(r.reviewedAt)}</dd>
                    </div>
                  ) : null}
                </dl>
                <p style={{ margin: "12px 0 0" }}>
                  <a className={v.link} href={`${here}/${r.id}`} aria-label={fill(t.openLabel, { kind: m.verification.kinds[r.kind], name: r.displayName })}>
                    {t.open}
                  </a>
                </p>
              </li>
            ))}
          </ul>
        )}

        {pages > 1 ? (
          <nav aria-label={m.moderation.pagesLabel} className={v.pager}>
            {page > 1 ? (
              <a className={v.link} href={link(status, page - 1)}>
                {m.moderation.prev}
              </a>
            ) : null}
            <span>{fill(m.moderation.pageOf, { page, pages })}</span>
            {page < pages ? (
              <a className={v.link} href={link(status, page + 1)}>
                {m.moderation.next}
              </a>
            ) : null}
          </nav>
        ) : null}
      </main>
    </>
  );
}

async function TicketBody({ lang, id: idPromise }: { lang: Locale; id: Promise<string> }) {
  const id = await idPromise;
  const here = `/${lang}/moderation/documents/${encodeURIComponent(id)}`;
  const user = await staffOnly(lang, here);
  // Unknown ids and the moderator's own documents look the same: not found.
  const ticket = await documentTicket(user, id);
  if (!ticket) notFound();

  const m = getMessages(lang);
  const t = m.moderation.tickets;
  const vm = m.verification;
  const categories = await listCategories({ includeHidden: true });
  const numbers = localeNames[lang].numbers;
  const date = new Intl.DateTimeFormat(numbers, { dateStyle: "medium", timeStyle: "short" });
  const mb = new Intl.NumberFormat(numbers, { maximumFractionDigits: 1, minimumFractionDigits: 1 });
  const d = ticket.document;
  const p = ticket.case.profile;
  const fields = profileFacts(ticket.case, lang, m, categories);
  const url = downloadUrl(d.id, user.id);
  const back = `/${lang}/moderation/documents?${new URLSearchParams({ status: d.reviewStatus })}`;

  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="moderation" />
      <main id="main" className={cabinet.page}>
        <p style={{ marginBottom: 20 }}>
          <a href={back} className={cabinet.linkAll} style={{ marginTop: 0 }}>
            {t.back}
          </a>
        </p>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{t.ticketTitle}</p>
            <h1 className={cabinet.hello}>{fill(t.heading, { kind: vm.kinds[d.kind], name: p.displayName })}</h1>
            <p className={cabinet.subtitle}>
              <span className={`${v.reviewPill} ${v[`review_${d.reviewStatus}`]}`}>{vm.review.statuses[d.reviewStatus]}</span>
            </p>
          </div>
        </header>

        <div className={`${v.two} ${v.section}`}>
          <div className={v.stack} style={{ marginTop: 0 }}>
            <section className={cabinet.card} aria-labelledby="ticket-profile">
              <h2 id="ticket-profile" className={cabinet.cardTitle}>
                {t.profileTitle}
              </h2>
              <p className={v.intro}>
                {fill(t.profileStatus, { status: m.onboarding.statuses[p.status] })}
              </p>
              <dl className={v.facts}>
                {fields.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value || vm.notFilled}</dd>
                  </div>
                ))}
              </dl>
              <p style={{ marginTop: 16 }}>
                <a className={cabinet.linkAll} href={`/${lang}/moderation/${p.id}`}>
                  {t.openProfileCase}
                </a>
              </p>
            </section>
          </div>

          <div className={v.stack} style={{ marginTop: 0 }}>
            <section className={cabinet.card} aria-labelledby="ticket-doc">
              <h2 id="ticket-doc" className={cabinet.cardTitle}>
                {t.documentTitle}
              </h2>
              <div className={v.ticketDoc}>
                <dl className={v.facts}>
                  <div>
                    <dt>{t.fileName}</dt>
                    <dd>{d.fileName}</dd>
                  </div>
                  <div>
                    <dt>{t.kind}</dt>
                    <dd>{vm.kinds[d.kind]}</dd>
                  </div>
                  <div>
                    <dt>{t.size}</dt>
                    <dd>{fill(vm.sizeMb, { size: mb.format(Math.max(d.sizeBytes / (1024 * 1024), 0.1)) })}</dd>
                  </div>
                  <div>
                    <dt>{t.uploaded}</dt>
                    <dd>
                      <time dateTime={d.createdAt.toISOString()}>{date.format(d.createdAt)}</time>
                    </dd>
                  </div>
                </dl>
                {ticket.sharedWithOthers ? <p className={`${cabinet.note} ${cabinet.noteWarn}`}>{t.sharedWarning}</p> : null}
                <p className={v.hint}>{m.moderation.docsNote}</p>
                {url ? (
                  <p style={{ margin: 0 }}>
                    <a className={v.link} href={url} download aria-label={`${vm.download}: ${d.fileName}`}>
                      {vm.download}
                    </a>
                  </p>
                ) : (
                  <p className={v.hint}>{t.downloadUnavailable}</p>
                )}
                <p className={v.hint}>{t.linkExpires}</p>
              </div>
            </section>

            <section className={cabinet.card} aria-labelledby="ticket-decision">
              <h2 id="ticket-decision" className={cabinet.cardTitle}>
                {m.moderation.decisionTitle}
              </h2>
              {d.reviewStatus === "rejected" && d.reviewReason ? (
                <div className={v.reason}>
                  <strong>{vm.reasonLabel}</strong>
                  {d.reviewReason}
                </div>
              ) : null}
              <div className={v.section}>
                <ModerationDecision
                  profileId={d.id}
                  actions={documentReviewActions(d.reviewStatus)}
                  m={{ ...m.moderation, errors: { ...m.moderation.errors, ...t.errors } }}
                  endpoint="/api/moderation/documents"
                  labels={t.actions}
                  reasonHint={t.reasonHint}
                />
              </div>
            </section>

            <section className={cabinet.card} aria-labelledby="ticket-history">
              <h2 id="ticket-history" className={cabinet.cardTitle}>
                {m.moderation.historyTitle}
              </h2>
              {ticket.history.length === 0 ? (
                <p className={v.intro}>{m.moderation.historyEmpty}</p>
              ) : (
                <ol className={`${v.history} ${v.section}`}>
                  {[...ticket.history].reverse().map((h) => (
                    <li key={h.id}>
                      <time dateTime={h.createdAt.toISOString()}>{date.format(h.createdAt)}</time> · <span className={v.who}>{m.moderation.actors[h.actor]}</span>
                      <p>
                        {h.fromStatus ? `${vm.review.statuses[h.fromStatus]} → ` : ""}
                        {vm.review.statuses[h.toStatus]}
                      </p>
                      {h.reason ? <p>{h.reason}</p> : null}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        </div>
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

export function DocumentQueuePage({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  return (
    <Shell lang={lang}>
      <QueueBody lang={lang} searchParams={searchParams} />
    </Shell>
  );
}

export function DocumentTicketPage({ lang, id }: { lang: Locale; id: Promise<string> }) {
  return (
    <Shell lang={lang}>
      <TicketBody lang={lang} id={id} />
    </Shell>
  );
}
