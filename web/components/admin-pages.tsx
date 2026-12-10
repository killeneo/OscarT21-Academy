import { isAdmin, isPersonRole } from "@/lib/auth/roles";
import { accountLabel } from "./role-labels";
import { notFound, redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { listAudit, listCategoriesForAdmin, listUsers } from "@/lib/admin/service";
import { ADMIN_PAGE_SIZE, CATEGORY_LOCALES, parseUserFilters, ROLE_FILTERS, USER_STATUSES, type UserFilters } from "@/lib/admin/validate";
import { getSessionUser, type SessionUser } from "@/lib/auth/session";
import { getMessages, localeNames, type Locale, type Messages } from "@/lib/i18n";
import { AppHeader } from "./app-header";
import { CategoryForm, UserStatusAction } from "./admin-forms";
import cabinet from "./cabinet.module.css";
import requests from "./requests.module.css";
import v from "./verification.module.css";

type Query = Record<string, string | string[] | undefined>;
type Section = "dashboard" | "users" | "categories" | "audit";
const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

/**
 * Server-side gate of every administration page: signed-out visitors go to log in; everyone who is not an
 * administrator (moderators included) gets the same 404 as for a page that does not exist.
 */
export async function adminOnly(lang: Locale, here: string): Promise<SessionUser> {
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(here)}`);
  if (!isAdmin(user)) notFound();
  return user;
}

export function Frame({ lang, user, section, m, children }: { lang: Locale; user: SessionUser; section: Section; m: Messages; children: ReactNode }) {
  const t = m.admin;
  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="admin" />
      <main id="main" className={cabinet.page}>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{t.title}</p>
            <h1 className={cabinet.hello}>{t.tabs[section]}</h1>
            <p className={cabinet.subtitle}>{t.subtitle}</p>
          </div>
        </header>
        <nav aria-label={t.tabsLabel}>
          <ul className={v.tabs}>
            {(["dashboard", "users", "categories", "audit"] as const).map((s) => (
              <li key={s}>
                <a href={s === "dashboard" ? `/${lang}/admin` : `/${lang}/admin/${s}`} className={v.tab} aria-current={s === section ? "page" : undefined}>
                  {t.tabs[s]}
                </a>
              </li>
            ))}
            <li>
              {/* Complaints are shared with moderators, so they live in the moderation section (ADR 0009). */}
              <a href={`/${lang}/moderation/complaints`} className={v.tab}>
                {t.tabs.complaints}
              </a>
            </li>
          </ul>
        </nav>
        {children}
      </main>
    </>
  );
}

function Pager({ m, page, total, href }: { m: Messages["admin"]; page: number; total: number; href: (p: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / ADMIN_PAGE_SIZE));
  if (pages <= 1) return null;
  return (
    <nav aria-label={m.pagesLabel} className={v.pager}>
      {page > 1 ? (
        <a className={v.link} href={href(page - 1)}>
          {m.prev}
        </a>
      ) : null}
      <span>{fill(m.pageOf, { page, pages })}</span>
      {page < pages ? (
        <a className={v.link} href={href(page + 1)}>
          {m.next}
        </a>
      ) : null}
    </nav>
  );
}

async function UsersBody({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  const f: UserFilters = parseUserFilters(await searchParams);
  const here = `/${lang}/admin/users`;
  const user = await adminOnly(lang, here);
  const m = getMessages(lang);
  const t = m.admin;
  const { rows, total } = await listUsers(f);
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium" });
  const href = (page: number) => {
    const p = new URLSearchParams();
    if (f.q) p.set("q", f.q);
    if (f.role) p.set("role", f.role);
    if (f.status) p.set("status", f.status);
    if (page > 1) p.set("page", String(page));
    const qs = p.toString();
    return qs ? `${here}?${qs}` : here;
  };

  return (
    <Frame lang={lang} user={user} section="users" m={m}>
      <form method="get" action={here} className={`${cabinet.card} ${v.section}`} role="search">
        <div className={v.filters}>
          <div className={v.field}>
            <label htmlFor="adm-q">{t.users.searchLabel}</label>
            <input id="adm-q" name="q" type="search" className={v.input} defaultValue={f.q} maxLength={80} />
          </div>
          <div className={v.field}>
            <label htmlFor="adm-role">{t.users.role}</label>
            <select id="adm-role" name="role" className={v.input} defaultValue={f.role ?? ""}>
              <option value="">{t.users.anyRole}</option>
              {ROLE_FILTERS.map((r) => (
                <option key={r} value={r}>
                  {isPersonRole(r) ? m.accountRoles.names[r] : m.accountRoles.kinds[r]}
                </option>
              ))}
            </select>
          </div>
          <div className={v.field}>
            <label htmlFor="adm-status">{t.users.status}</label>
            <select id="adm-status" name="status" className={v.input} defaultValue={f.status ?? ""}>
              <option value="">{t.users.anyStatus}</option>
              {USER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t.statuses[s]}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className={requests.buttons} style={{ marginTop: 16 }}>
          <button type="submit" className={requests.primary}>
            {t.users.apply}
          </button>
          <a href={here} className={v.link}>
            {t.users.reset}
          </a>
        </div>
      </form>

      <p className={`${cabinet.muted} ${v.section}`} role="status">
        {fill(t.users.total, { n: total })}
      </p>
      <p className={v.hint}>{t.users.adminNote}</p>

      {rows.length === 0 ? (
        <p className={`${cabinet.muted} ${v.section}`}>{t.users.empty}</p>
      ) : (
        <ul className={requests.list}>
          {rows.map((u) => (
            <li key={u.id} className={requests.item}>
              <div className={requests.head}>
                <p className={requests.who}>
                  <a href={`${here}/${u.id}`} aria-label={fill(t.userCard.open, { name: u.displayName || u.email || "—" })}>
                    {u.displayName || u.email || "—"}
                  </a>
                </p>
                <p className={`${requests.status} ${u.status === "suspended" ? requests.statusStop : ""}`}>{t.statuses[u.status]}</p>
              </div>
              <dl className={requests.facts}>
                <div>
                  <dt>{t.users.email}</dt>
                  <dd>
                    {u.email ?? t.users.noEmail}
                    {u.email && !u.emailVerified ? ` (${t.users.emailUnverified})` : ""}
                  </dd>
                </div>
                <div>
                  <dt>{t.users.role}</dt>
                  <dd>{accountLabel(m.accountRoles, u)}</dd>
                </div>
                <div>
                  <dt>{t.users.registered}</dt>
                  <dd>{date.format(u.createdAt)}</dd>
                </div>
              </dl>
              {u.id === user.id ? (
                <p className={v.hint} style={{ marginTop: 12 }}>
                  {t.users.you}
                </p>
              ) : u.accountKind === "admin" ? null : (
                <UserStatusAction m={t} userId={u.id} status={u.status} userName={u.displayName || u.email || u.id} />
              )}
            </li>
          ))}
        </ul>
      )}
      <Pager m={t} page={f.page} total={total} href={href} />
    </Frame>
  );
}

async function CategoriesBody({ lang }: { lang: Locale }) {
  const user = await adminOnly(lang, `/${lang}/admin/categories`);
  const m = getMessages(lang);
  const t = m.admin;
  const rows = await listCategoriesForAdmin();
  const locales = CATEGORY_LOCALES.map((code) => ({ code, label: localeNames[code].name }));

  return (
    <Frame lang={lang} user={user} section="categories" m={m}>
      <p className={`${v.intro} ${v.section}`}>{t.categories.intro}</p>
      <div className={v.two}>
        <ul className={v.docs}>
          {rows.map((c) => (
            <li key={c.slug} className={cabinet.card}>
              <details>
                <summary style={{ cursor: "pointer", minHeight: 44, display: "flex", flexWrap: "wrap", gap: "6px 12px", alignItems: "center" }}>
                  <strong>{c.name[lang] ?? c.name.ru}</strong>
                  <code>{c.slug}</code>
                  {!c.isActive ? <span className={v.badge}>{t.categories.hiddenBadge}</span> : null}
                  <span className={v.hint}>{fill(t.categories.profiles, { n: c.profiles })}</span>
                </summary>
                <div className={v.section}>
                  <CategoryForm m={t} locales={locales} slug={c.slug} initial={{ name: c.name, sortOrder: c.sortOrder, isActive: c.isActive }} />
                </div>
              </details>
            </li>
          ))}
        </ul>
        <section className={cabinet.card} aria-labelledby="cat-new">
          <h2 id="cat-new" className={cabinet.cardTitle}>
            {t.categories.createTitle}
          </h2>
          <div className={v.section}>
            <CategoryForm m={t} locales={locales} initial={{ name: {}, sortOrder: (rows.at(-1)?.sortOrder ?? 0) + 10, isActive: true }} />
          </div>
        </section>
      </div>
    </Frame>
  );
}

async function AuditBody({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  const raw = Number((await searchParams).page);
  const page = Number.isInteger(raw) && raw >= 1 && raw <= 1000 ? raw : 1;
  const here = `/${lang}/admin/audit`;
  const user = await adminOnly(lang, here);
  const m = getMessages(lang);
  const t = m.admin;
  const { rows, total } = await listAudit(page);
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium", timeStyle: "short" });
  const actionLabel = (a: string) => {
    const key = a.replace(".", "_");
    return Object.hasOwn(t.audit.actions, key) ? t.audit.actions[key as keyof typeof t.audit.actions] : a;
  };
  const roleLabel = (k: string | null) => (k && Object.hasOwn(m.accountRoles.kinds, k) ? m.accountRoles.kinds[k as keyof typeof m.accountRoles.kinds] : "");

  return (
    <Frame lang={lang} user={user} section="audit" m={m}>
      <p className={`${v.intro} ${v.section}`}>{t.audit.intro}</p>
      {rows.length === 0 ? (
        <p className={cabinet.muted}>{t.audit.empty}</p>
      ) : (
        <ol className={`${v.history} ${v.section}`}>
          {rows.map((r) => (
            <li key={r.id}>
              <time dateTime={r.createdAt.toISOString()}>{date.format(r.createdAt)}</time> ·{" "}
              <span className={v.who}>{r.actorName !== null ? `${r.actorName || "—"} (${roleLabel(r.actorRole)})` : t.audit.operator}</span>
              <p>
                <strong>{actionLabel(r.action)}</strong>
                {r.targetName !== null || r.targetEmail !== null ? `: ${r.targetName || r.targetEmail}` : ""}
                {r.slug ? `: ${r.slug}` : ""}
              </p>
              {r.reason ? (
                <p>
                  {t.audit.reason}: {r.reason}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      <Pager m={t} page={page} total={total} href={(p) => (p > 1 ? `${here}?page=${p}` : here)} />
    </Frame>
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

export const AdminUsersPage = ({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) => (
  <Shell lang={lang}>
    <UsersBody lang={lang} searchParams={searchParams} />
  </Shell>
);
export const AdminCategoriesPage = ({ lang }: { lang: Locale }) => (
  <Shell lang={lang}>
    <CategoriesBody lang={lang} />
  </Shell>
);
export const AdminAuditPage = ({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) => (
  <Shell lang={lang}>
    <AuditBody lang={lang} searchParams={searchParams} />
  </Shell>
);
