import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser } from "@/lib/auth/session";
import { getMessages, localeNames, type Locale } from "@/lib/i18n";
import { listForParent, listForSpecialist } from "@/lib/requests/service";
import { availableActions, type RequestStatus } from "@/lib/requests/state";
import { listCategories } from "@/lib/search/specialists";
import { AppHeader } from "./app-header";
import { ArrowIcon } from "./icons";
import { RequestActions } from "./request-actions";
import cabinet from "./cabinet.module.css";
import styles from "./requests.module.css";

const STOPPED: RequestStatus[] = ["declined", "cancelled", "refund"];
const DONE: RequestStatus[] = ["completed", "paid"];

/** Requests of the signed-in parent (sent) or specialist (received). Only the user's own, chosen by the session. */
async function Body({ lang }: { lang: Locale }) {
  const m = getMessages(lang);
  const r = m.requests;
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(`/${lang}/requests`)}`);

  const isParent = user.role === "parent";
  const isSpecialist = user.role === "specialist";
  const [items, categories] =
    isParent || isSpecialist
      ? await Promise.all([isParent ? listForParent(user.id) : listForSpecialist(user.id), listCategories({ includeHidden: true })])
      : [[], []];
  const categoryName = (slug: string) => categories.find((c) => c.slug === slug)?.name[lang] ?? categories.find((c) => c.slug === slug)?.name.ru ?? slug;
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium" });
  const actor = isSpecialist ? "specialist" : "parent";

  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} role={user.role} m={m} current="requests" />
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
                <div className={styles.head}>
                  <p className={styles.who}>
                    <span className="sr-only">{isSpecialist ? r.fromParent : r.toSpecialist}: </span>
                    {isParent ? (
                      <a href={`/${lang}/specialists/${it.specialistId}?${new URLSearchParams({ back: `/${lang}/requests` })}`}>{it.counterpartName}</a>
                    ) : (
                      it.counterpartName
                    )}
                  </p>
                  <p className={`${styles.status} ${STOPPED.includes(it.status) ? styles.statusStop : DONE.includes(it.status) ? styles.statusDone : ""}`}>
                    {r.statuses[it.status]}
                  </p>
                </div>
                <dl className={styles.facts}>
                  <div>
                    <dt>{r.sentOn}</dt>
                    <dd>{date.format(it.createdAt)}</dd>
                  </div>
                  <div>
                    <dt>{r.direction}</dt>
                    <dd>{categoryName(it.helpDirection)}</dd>
                  </div>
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
                <RequestActions requestId={it.id} actions={availableActions(actor, it.status)} m={r} />
              </li>
            ))}
          </ul>
        )}
      </main>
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
