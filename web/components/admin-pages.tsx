import { isAdmin, isPersonRole } from "@/lib/auth/roles";
import { accountLabel } from "./role-labels";
import { notFound, redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { getAttention, type Attention } from "@/lib/admin/dashboard";
import { listAudit, listCategoriesForAdmin, listUsers } from "@/lib/admin/service";
import { ADMIN_PAGE_SIZE, CATEGORY_LOCALES, parseUserFilters, ROLE_FILTERS, USER_STATUSES, type UserFilters } from "@/lib/admin/validate";
import { getSessionUser, type SessionUser } from "@/lib/auth/session";
import { getMessages, localeNames, type Locale, type Messages } from "@/lib/i18n";
import { AppHeader } from "./app-header";
import { CategoryForm } from "./admin-forms";
import { AdminMenuScroll } from "./admin-menu-scroll";
import a from "./admin.module.css";
import cabinet from "./cabinet.module.css";
import requests from "./requests.module.css";
import v from "./verification.module.css";

type Query = Record<string, string | string[] | undefined>;
export type AdminSection = "home" | "stats" | "users" | "organizations" | "categories" | "audit";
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

/** Queue sizes for the menu and the home page; `null` when the query fails (the menu then shows no numbers). */
export async function loadAttention(): Promise<Attention | null> {
  try {
    return await getAttention();
  } catch (err) {
    console.error("admin: queue counts failed to load", err instanceof Error ? err.name : "unknown");
    return null;
  }
}

type MenuItem = { key: string; label: string; href: string; current?: boolean; count?: number; moderation?: boolean };

/** The administration menu: grouped links; queues of the moderation section carry how many cases wait. */
function Menu({ lang, section, m, attention }: { lang: Locale; section: AdminSection; m: Messages; attention: Attention | null }) {
  const p = m.admin.panel;
  const own = (s: AdminSection, href: string): MenuItem => ({ key: s, label: p.items[s], href, current: s === section });
  const groups: [string, MenuItem[]][] = [
    [p.groups.overview, [own("home", `/${lang}/admin`), own("stats", `/${lang}/admin/stats`)]],
    [p.groups.people, [own("users", `/${lang}/admin/users`), own("organizations", `/${lang}/admin/organizations`)]],
    [
      p.groups.moderation,
      [
        { key: "q-spec", label: p.items.specialistQueue, href: `/${lang}/moderation`, count: attention?.specialists, moderation: true },
        { key: "q-org", label: p.items.orgQueue, href: `/${lang}/moderation/organizations`, count: attention?.organizations, moderation: true },
        // Complaints are shared with moderators, so they live in the moderation section (ADR 0009).
        { key: "q-compl", label: p.items.complaints, href: `/${lang}/moderation/complaints`, count: attention?.complaints, moderation: true },
      ],
    ],
    [p.groups.settings, [own("categories", `/${lang}/admin/categories`), own("audit", `/${lang}/admin/audit`)]],
  ];
  return (
    <nav aria-label={p.menuLabel} className={a.menu} data-admin-menu>
      <div className={a.menuInner} data-admin-menu-strip>
        {groups.map(([name, items], gi) => (
          <div key={name} className={a.group}>
            <p id={`admin-menu-${gi}`} className={a.groupName}>
              {name}
            </p>
            <ul className={a.groupList} aria-labelledby={`admin-menu-${gi}`}>
              {items.map((it) => (
                <li key={it.key}>
                  <a href={it.href} className={a.item} aria-current={it.current ? "page" : undefined}>
                    {it.label}
                    {it.moderation ? <span className="sr-only">({p.toModeration})</span> : null}
                    {it.count ? (
                      <span className={a.count}>
                        <span className="sr-only">{fill(p.waiting, { n: it.count })}</span>
                        <span aria-hidden="true">{it.count > 99 ? "99+" : it.count}</span>
                      </span>
                    ) : null}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <AdminMenuScroll />
    </nav>
  );
}

/**
 * The frame of every administration page: the site header, the administration menu and the page's own heading and
 * one-line explanation. `title` and `intro` default to the section's.
 */
export async function Frame({
  lang, user, section, m, title, intro, children,
}: { lang: Locale; user: SessionUser; section: AdminSection; m: Messages; title?: string; intro?: string; children: ReactNode }) {
  const p = m.admin.panel;
  const attention = await loadAttention();
  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="admin" />
      <main id="main" className={cabinet.page}>
        <div className={a.layout}>
          <Menu lang={lang} section={section} m={m} attention={attention} />
          <div>
            <header className={a.head}>
              <p className={cabinet.eyebrow}>{m.admin.title}</p>
              <h1 className={a.title}>{title ?? p.items[section]}</h1>
              <p className={a.intro}>{intro ?? p.intro[section]}</p>
            </header>
            <div className={a.body}>{children}</div>
          </div>
        </div>
      </main>
    </>
  );
}

export function Pager({ m, page, total, href, label, size = ADMIN_PAGE_SIZE }: { m: Messages["admin"]; page: number; total: number; href: (p: number) => string; label?: string; size?: number }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  return (
    <nav aria-label={label ?? m.pagesLabel} className={v.pager}>
      {page > 1 ? (
        <a className={v.link} href={href(Math.min(page - 1, pages))}>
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

/** Account status as a chip: the word is always there, the colour only repeats it. */
export function StatusChip({ m, status }: { m: Messages["admin"]; status: "active" | "suspended" }) {
  return <span className={`${a.chip} ${status === "suspended" ? a.chipStop : ""}`}>{m.statuses[status]}</span>;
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
      <form method="get" action={here} className={a.panel} role="search">
        <div className={a.filters}>
          <div className={`${v.field} ${a.grow}`}>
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
          <div className={a.filterButtons}>
            <button type="submit" className={requests.primary}>
              {t.users.apply}
            </button>
            <a href={here} className={v.link}>
              {t.users.reset}
            </a>
          </div>
        </div>
      </form>

      <section className={a.panel} aria-labelledby="users-total">
        <div className={a.panelHead}>
          <p id="users-total" className={a.total} role="status">
            {fill(t.users.total, { n: total })}
          </p>
          <p className={a.hint}>{t.users.adminNote}</p>
        </div>
        {rows.length === 0 ? (
          <p className={cabinet.muted}>{t.users.empty}</p>
        ) : (
          <div className={a.scroll} role="region" aria-labelledby="users-total" tabIndex={0}>
            <table className={a.table}>
              <thead>
                <tr>
                  <th scope="col">{t.panel.table.name}</th>
                  <th scope="col">{t.users.role}</th>
                  <th scope="col">{t.users.status}</th>
                  <th scope="col">{t.users.registered}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => {
                  const name = u.displayName || u.email || "—";
                  return (
                    <tr key={u.id}>
                      <th scope="row">
                        <a href={`${here}/${u.id}`} className={a.name} aria-label={fill(t.userCard.open, { name })}>
                          {name}
                        </a>
                        {u.id === user.id ? <span className={a.sub}>{t.users.you}</span> : null}
                        <span className={a.sub}>
                          {u.email ?? t.users.noEmail}
                          {u.email && !u.emailVerified ? ` (${t.users.emailUnverified})` : ""}
                        </span>
                      </th>
                      <td>{accountLabel(m.accountRoles, u)}</td>
                      <td>
                        <StatusChip m={t} status={u.status} />
                      </td>
                      <td className={a.nowrap}>{date.format(u.createdAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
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
      <details className={a.panel}>
        <summary className={a.addSummary}>{t.panel.categoriesAdd}</summary>
        <h2 className="sr-only">{t.categories.createTitle}</h2>
        <CategoryForm m={t} locales={locales} initial={{ name: {}, sortOrder: (rows.at(-1)?.sortOrder ?? 0) + 10, isActive: true }} />
      </details>

      <section className={a.panel} aria-labelledby="cat-list">
        <div className={a.panelHead}>
          <h2 id="cat-list" className={a.panelTitle}>
            {t.panel.items.categories}
          </h2>
        </div>
        <p className={a.hint}>{t.categories.intro}</p>
        <ul className={a.catList} style={{ marginTop: 12 }}>
          {rows.map((c) => (
            <li key={c.slug}>
              <details>
                <summary className={a.catSummary}>
                  <span className={a.catName}>{c.name[lang] ?? c.name.ru}</span>
                  {!c.isActive ? <span className={`${a.chip} ${a.chipMuted}`}>{t.categories.hiddenBadge}</span> : null}
                  <span className={a.hint}>{fill(t.categories.profiles, { n: c.profiles })}</span>
                  <span className={a.catEdit} aria-hidden="true">
                    {t.panel.categoryEdit}
                  </span>
                </summary>
                <div className={a.catForm}>
                  <p className={a.hint}>
                    {t.categories.slug}: <code>{c.slug}</code>
                  </p>
                  <CategoryForm m={t} locales={locales} slug={c.slug} initial={{ name: c.name, sortOrder: c.sortOrder, isActive: c.isActive }} />
                </div>
              </details>
            </li>
          ))}
        </ul>
      </section>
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
  const dayFmt = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "long" });
  const timeFmt = new Intl.DateTimeFormat(localeNames[lang].numbers, { timeStyle: "short" });
  const actionLabel = (x: string) => {
    const key = x.replace(".", "_");
    return Object.hasOwn(t.audit.actions, key) ? t.audit.actions[key as keyof typeof t.audit.actions] : x;
  };
  const roleLabel = (k: string | null) => (k && Object.hasOwn(m.accountRoles.kinds, k) ? m.accountRoles.kinds[k as keyof typeof m.accountRoles.kinds] : "");
  // Rows come newest first, so consecutive rows of one day form one block.
  const days: { day: string; rows: typeof rows }[] = [];
  for (const r of rows) {
    const day = dayFmt.format(r.createdAt);
    if (days.at(-1)?.day === day) days.at(-1)!.rows.push(r);
    else days.push({ day, rows: [r] });
  }

  return (
    <Frame lang={lang} user={user} section="audit" m={m}>
      <div className={a.panel}>
        {rows.length === 0 ? (
          <p className={cabinet.muted}>{t.audit.empty}</p>
        ) : (
          days.map((d, i) => (
            <section key={d.day} className={a.day} aria-labelledby={`audit-day-${i}`}>
              <h2 id={`audit-day-${i}`} className={a.dayTitle}>
                {d.day}
              </h2>
              <ol className={a.entries}>
                {d.rows.map((r) => {
                  const target = r.targetName !== null || r.targetEmail !== null ? r.targetName || r.targetEmail : r.slug;
                  return (
                    <li key={r.id} className={a.entry}>
                      <time dateTime={r.createdAt.toISOString()}>{timeFmt.format(r.createdAt)}</time>
                      <div>
                        <p>
                          <span className={a.entryWhat}>{actionLabel(r.action)}</span>
                          {target ? `: ${target}` : ""}
                        </p>
                        <p className={a.entryMeta}>{r.actorName !== null ? `${r.actorName || "—"}${roleLabel(r.actorRole) ? ` · ${roleLabel(r.actorRole)}` : ""}` : t.audit.operator}</p>
                        {r.reason ? (
                          <p className={a.entryReason}>
                            {t.audit.reason}: {r.reason}
                          </p>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))
        )}
      </div>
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
