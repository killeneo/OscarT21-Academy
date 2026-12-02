import { notFound, redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { getSessionUser, type SessionUser } from "@/lib/auth/session";
import { COMPLAINT_STATUSES, COMPLAINT_TARGETS, COMPLAINTS_PAGE_SIZE, nextStatuses, parseComplaintFilters } from "@/lib/complaints/rules";
import { getComplaintForStaff, listComplaints, myComplaints } from "@/lib/complaints/service";
import { getMessages, localeNames, type Locale, type Messages } from "@/lib/i18n";
import { AppHeader } from "./app-header";
import { ArrowIcon } from "./icons";
import { ComplaintDecisionForm } from "./complaint-decision-form";
import { ModerationSections } from "./moderation-org-pages";
import cabinet from "./cabinet.module.css";
import styles from "./complaints.module.css";
import v from "./verification.module.css";

type Query = Record<string, string | string[] | undefined>;
const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

/** Moderators and administrators only; everyone else gets the same 404 as for a page that does not exist. */
async function staffOnly(lang: Locale, here: string): Promise<SessionUser> {
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(here)}`);
  if (user.role !== "moderator" && user.role !== "admin") notFound();
  return user;
}

function StatusBadge({ status, m }: { status: keyof Messages["complaints"]["statuses"]; m: Messages }) {
  const open = status === "new" || status === "in_review";
  return <span className={`${styles.badge} ${open ? styles.badgeOpen : ""}`}>{m.complaints.statuses[status]}</span>;
}

function Pager({ t, page, total, href }: { t: Messages["admin"]; page: number; total: number; href: (p: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / COMPLAINTS_PAGE_SIZE));
  if (pages <= 1) return null;
  return (
    <nav aria-label={t.pagesLabel} className={v.pager}>
      {page > 1 ? (
        <a className={v.link} href={href(page - 1)}>
          {t.prev}
        </a>
      ) : null}
      <span>{fill(t.pageOf, { page, pages })}</span>
      {page < pages ? (
        <a className={v.link} href={href(page + 1)}>
          {t.next}
        </a>
      ) : null}
    </nav>
  );
}

function StaffFrame({ lang, user, m, title, children }: { lang: Locale; user: SessionUser; m: Messages; title: string; children: ReactNode }) {
  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} role={user.role} m={m} current="moderation" />
      <main id="main" className={cabinet.page}>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{m.complaints.staff.title}</p>
            <h1 className={cabinet.hello}>{title}</h1>
            <p className={cabinet.subtitle}>{m.complaints.staff.intro}</p>
          </div>
        </header>
        <ModerationSections lang={lang} current="complaints" m={m} />
        {children}
      </main>
    </>
  );
}

async function StaffListBody({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  const q = await searchParams;
  const f = parseComplaintFilters(q);
  const here = `/${lang}/moderation/complaints`;
  const user = await staffOnly(lang, here);
  const m = getMessages(lang);
  const t = m.complaints.staff;
  const { rows, total } = await listComplaints(f);
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium", timeStyle: "short" });
  const statusValue = f.status ?? (f.open ? "open" : "all");
  const href = (p: number) => {
    const sp = new URLSearchParams();
    sp.set("status", statusValue);
    if (f.target) sp.set("type", f.target);
    if (p > 1) sp.set("page", String(p));
    return `${here}?${sp}`;
  };

  return (
    <StaffFrame lang={lang} user={user} m={m} title={t.title}>
      <form method="get" action={here} className={styles.filters} aria-label={t.filtersLabel}>
        <div>
          <label htmlFor="cf-status" className={styles.label}>
            {t.status}
          </label>
          <select id="cf-status" name="status" defaultValue={statusValue} className={styles.select}>
            <option value="open">{t.open}</option>
            <option value="all">{t.all}</option>
            {COMPLAINT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {m.complaints.statuses[s]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="cf-type" className={styles.label}>
            {t.type}
          </label>
          <select id="cf-type" name="type" defaultValue={f.target ?? ""} className={styles.select}>
            <option value="">{t.anyType}</option>
            {COMPLAINT_TARGETS.map((s) => (
              <option key={s} value={s}>
                {m.complaints.targets[s]}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={styles.primary}>
          {t.apply}
        </button>
      </form>
      <p role="status">{fill(t.total, { n: total })}</p>
      {rows.length === 0 ? (
        <p className={cabinet.muted}>{t.empty}</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <caption className="sr-only">{t.title}</caption>
            <thead>
              <tr>
                <th scope="col">{t.created}</th>
                <th scope="col">{t.type}</th>
                <th scope="col">{m.complaints.reasonLabel}</th>
                <th scope="col">{t.reporter}</th>
                <th scope="col">{t.reported}</th>
                <th scope="col">{t.status}</th>
                <th scope="col">
                  <span className="sr-only">{t.openCard}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{date.format(r.createdAt)}</td>
                  <td>{m.complaints.targets[r.target]}</td>
                  <td>{m.complaints.reasons[r.reason]}</td>
                  <td>{r.reporterName ?? t.deletedUser}</td>
                  <td>{r.reportedName ?? t.noAccount}</td>
                  <td>
                    <StatusBadge status={r.status} m={m} />
                  </td>
                  <td>
                    <a href={`${here}/${r.id}`} aria-label={`${t.openCard}: ${m.complaints.targets[r.target]}, ${date.format(r.createdAt)}`}>
                      {t.openCard}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager t={m.admin} page={f.page} total={total} href={href} />
    </StaffFrame>
  );
}

async function StaffCardBody({ lang, id }: { lang: Locale; id: Promise<string> }) {
  const complaintId = await id;
  const list = `/${lang}/moderation/complaints`;
  const user = await staffOnly(lang, `${list}/${complaintId}`);
  const m = getMessages(lang);
  const t = m.complaints.staff;
  const result = await getComplaintForStaff(user.id, complaintId);
  if (!result.ok && result.error !== "forbidden") notFound();
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium", timeStyle: "short" });
  const isAdmin = user.role === "admin";
  const back = (
    <p className={v.section}>
      <a href={list} className={cabinet.linkAll}>
        {t.back} <ArrowIcon className={cabinet.arrow} />
      </a>
    </p>
  );
  if (!result.ok) {
    return (
      <StaffFrame lang={lang} user={user} m={m} title={t.title}>
        <p className={cabinet.muted}>{t.ownComplaint}</p>
        {back}
      </StaffFrame>
    );
  }
  const c = result.value;
  const roleName = (r: string) => (Object.hasOwn(m.admin.roles, r) ? m.admin.roles[r as keyof Messages["admin"]["roles"]] : r);
  const party = (p: typeof c.reporter, empty: string) =>
    p ? (
      <>
        {p.name || "—"} ({roleName(p.role)}
        {p.status === "suspended" ? `, ${m.admin.statuses.suspended}` : ""})
        {isAdmin ? (
          <>
            {" · "}
            <a href={`/${lang}/admin/users/${p.id}`} aria-label={`${t.openUserCard}: ${p.name || "—"}`}>
              {t.openUserCard}
            </a>
          </>
        ) : null}
      </>
    ) : (
      empty
    );
  const profileId = c.profileId ?? c.reportedProfileId;
  const options = nextStatuses(c.status);

  return (
    <StaffFrame lang={lang} user={user} m={m} title={fill(t.cardTitle, { date: date.format(c.createdAt) })}>
      <section className={styles.card} aria-labelledby="complaint-facts">
        <h2 id="complaint-facts">{t.details}</h2>
        <dl className={styles.facts}>
          <dt>{t.status}</dt>
          <dd>
            <StatusBadge status={c.status} m={m} />
          </dd>
          <dt>{t.type}</dt>
          <dd>{m.complaints.targets[c.target]}</dd>
          <dt>{m.complaints.reasonLabel}</dt>
          <dd>{m.complaints.reasons[c.reason]}</dd>
          <dt>{t.reporter}</dt>
          <dd>{party(c.reporter, t.deletedUser)}</dd>
          <dt>{t.reported}</dt>
          <dd>{party(c.reported, t.noAccount)}</dd>
          <dt>{t.body}</dt>
          <dd className={styles.pre}>{c.body || t.noBody}</dd>
        </dl>
        {c.target === "request_message" ? (
          <div>
            <h3 className={styles.label}>{t.snapshot}</h3>
            <p className={styles.hint}>{t.snapshotHint}</p>
            <blockquote className={styles.quote}>{c.messageSnapshot || "—"}</blockquote>
            {c.messageDeleted ? <p className={styles.hint}>{t.messageDeleted}</p> : null}
          </div>
        ) : null}
      </section>

      <section className={styles.card} aria-labelledby="complaint-links">
        <h2 id="complaint-links">{t.links}</h2>
        <ul className={styles.links}>
          {profileId ? (
            <>
              <li>
                <a href={`/${lang}/specialists/${profileId}`}>{t.openProfile}</a>
              </li>
              <li>
                <a href={`/${lang}/moderation/${profileId}`}>{t.openModerationProfile}</a>
              </li>
            </>
          ) : null}
          {c.requestId ? (
            <li>
              <a href={`/${lang}/moderation/requests/${c.requestId}?complaint=${c.id}`}>{t.openChat}</a>
            </li>
          ) : null}
        </ul>
        {c.requestId ? <p className={styles.hint}>{t.chatHint}</p> : null}
      </section>

      <section className={styles.card} aria-labelledby="complaint-decision">
        {options.length > 0 ? (
          <ComplaintDecisionForm id={c.id} options={options} t={t} />
        ) : (
          <>
            <h2 id="complaint-decision">{t.decisionTitle}</h2>
            <p role="status">{t.final}</p>
            <dl className={styles.facts}>
              <dt>{t.resolution}</dt>
              <dd className={styles.pre}>{c.resolution}</dd>
              {c.closedAt ? (
                <>
                  <dt>{t.closedAt}</dt>
                  <dd>{date.format(c.closedAt)}</dd>
                </>
              ) : null}
            </dl>
          </>
        )}
      </section>

      <section className={styles.card} aria-labelledby="complaint-history">
        <h2 id="complaint-history">{t.history}</h2>
        <ol className={styles.history}>
          {c.events.map((e, i) => (
            <li key={i}>
              {date.format(e.createdAt)} — {m.complaints.statuses[e.to]}
              {e.actorName ? ` · ${e.actorName}` : ""}
              {e.reason ? <span className={styles.pre}>{`: ${e.reason}`}</span> : null}
            </li>
          ))}
        </ol>
      </section>
      {back}
    </StaffFrame>
  );
}

async function MyListBody({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  const q = await searchParams;
  const raw = Number(Array.isArray(q.page) ? q.page[0] : q.page);
  const page = Number.isInteger(raw) && raw >= 1 && raw <= 1000 ? raw : 1;
  const here = `/${lang}/complaints`;
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(here)}`);
  const m = getMessages(lang);
  const t = m.complaints.mine;
  const { rows, total } = await myComplaints(user.id, page);
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium" });

  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} role={user.role} m={m} current="notifications" />
      <main id="main" className={cabinet.page}>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{m.cabinet.eyebrow}</p>
            <h1 className={cabinet.hello}>{t.title}</h1>
            <p className={cabinet.subtitle}>{t.subtitle}</p>
          </div>
        </header>
        {rows.length === 0 ? (
          <p className={cabinet.muted}>{t.empty}</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <caption className="sr-only">{t.title}</caption>
              <thead>
                <tr>
                  <th scope="col">{t.sentOn}</th>
                  <th scope="col">{t.target}</th>
                  <th scope="col">{m.complaints.reasonLabel}</th>
                  <th scope="col">{t.status}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{date.format(r.createdAt)}</td>
                    <td>{m.complaints.targets[r.target]}</td>
                    <td>{m.complaints.reasons[r.reason]}</td>
                    <td>
                      <StatusBadge status={r.status} m={m} />
                      {r.closedAt ? <span className={styles.hint}> {fill(t.closedOn, { date: date.format(r.closedAt) })}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager t={m.admin} page={page} total={total} href={(p) => `${here}?page=${p}`} />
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

export function StaffComplaintsPage({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  return (
    <Shell lang={lang}>
      <StaffListBody lang={lang} searchParams={searchParams} />
    </Shell>
  );
}

export function StaffComplaintPage({ lang, id }: { lang: Locale; id: Promise<string> }) {
  return (
    <Shell lang={lang}>
      <StaffCardBody lang={lang} id={id} />
    </Shell>
  );
}

export function MyComplaintsPage({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  return (
    <Shell lang={lang}>
      <MyListBody lang={lang} searchParams={searchParams} />
    </Shell>
  );
}
