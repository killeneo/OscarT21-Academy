import { Suspense, type ReactNode } from "react";
import {
  getActivity, getCompleteness, getOverview, getProfileStats, listOrganizations, categoryNames,
  type ActivityDay, type Count,
} from "@/lib/admin/dashboard";
import {
  COMPLETENESS_BANDS, COMPLETENESS_FIELDS, DASHBOARD_PERIODS, ORG_PAGE_SIZE, ORG_STATUSES, ORG_TYPES,
  completenessPct, parseDashboardQuery, share, type CompletenessSummary, type DashboardQuery,
} from "@/lib/admin/dashboard-rules";
import { getMessages, localeNames, type Locale, type Messages } from "@/lib/i18n";
import { adminOnly, Frame } from "./admin-pages";
import { ScrollToHash } from "./scroll-to-hash";
import cabinet from "./cabinet.module.css";
import d from "./dashboard.module.css";
import requests from "./requests.module.css";
import v from "./verification.module.css";

type Query = Record<string, string | string[] | undefined>;
type T = Messages["admin"]["dashboard"];
const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

/** A label from a dictionary of the interface, or the raw key when the dictionary does not know it. */
function label(dict: object, key: string, fallback: string): string {
  if (!key) return fallback;
  return Object.hasOwn(dict, key) ? String((dict as Record<string, unknown>)[key]) : key;
}

/** A section result: the value, or `null` when its queries failed (the section then shows an error). */
async function settle<V>(p: Promise<V>): Promise<V | null> {
  try {
    return await p;
  } catch (err) {
    // The error class only: query text and parameters stay out of the logs.
    console.error("admin dashboard: a section failed to load", err instanceof Error ? err.name : "unknown");
    return null;
  }
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={`${cabinet.card} ${d.section}`}>
      <h2 id={`${id}-title`} className={cabinet.cardTitle}>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Failed({ t }: { t: T }) {
  return (
    <p role="alert" className={d.error}>
      {t.error}
    </p>
  );
}

function Stats({ items, nf }: { items: [string, number | string][]; nf: Intl.NumberFormat }) {
  return (
    <dl className={d.stats}>
      {items.map(([k, n]) => (
        <div key={k} className={d.stat}>
          <dt>{k}</dt>
          <dd>{typeof n === "number" ? nf.format(n) : n}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A count per value with its share; the bar repeats the share that is also written as a number. */
function Breakdown({ id, caption, rows, t, nf }: { id: string; caption: string; rows: { label: string; n: number }[]; t: T; nf: Intl.NumberFormat }) {
  const total = rows.reduce((a, r) => a + r.n, 0);
  return (
    <div className={d.block}>
      <h3 id={id} className={d.caption}>
        {caption}
      </h3>
      {rows.length === 0 || total === 0 ? (
        <p className={cabinet.muted}>{t.empty}</p>
      ) : (
        <table className={d.table} aria-labelledby={id}>
          <thead>
            <tr>
              <th scope="col">{t.value}</th>
              <th scope="col" className={d.num}>
                {t.count}
              </th>
              <th scope="col">{t.share}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const pct = share(r.n, total);
              return (
                <tr key={`${r.label}-${i}`}>
                  <th scope="row">{r.label}</th>
                  <td className={d.num}>{nf.format(r.n)}</td>
                  <td>
                    <span className={d.shareCell}>
                      <span className={d.bar} aria-hidden="true">
                        <span style={{ width: `${pct}%` }} />
                      </span>
                      {fill(t.pct, { n: pct })}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function CompletenessTable({ id, caption, fields, s, t, nf }: { id: string; caption: string; fields: string; s: CompletenessSummary; t: T; nf: Intl.NumberFormat }) {
  return (
    <div className={d.block}>
      <h3 id={id} className={d.caption}>
        {caption}
      </h3>
      {s.total === 0 ? (
        <p className={cabinet.muted}>{t.empty}</p>
      ) : (
        <>
          <p className={d.lead}>{fill(t.completeness.average, { n: s.average, total: nf.format(s.total) })}</p>
          <table className={d.table} aria-labelledby={id}>
            <thead>
              <tr>
                <th scope="col">{t.completeness.band}</th>
                <th scope="col" className={d.num}>
                  {t.count}
                </th>
                <th scope="col">{t.share}</th>
              </tr>
            </thead>
            <tbody>
              {COMPLETENESS_BANDS.map((b) => {
                const pct = share(s.bands[b], s.total);
                return (
                  <tr key={b}>
                    <th scope="row">{t.completeness.bands[b]}</th>
                    <td className={d.num}>{nf.format(s.bands[b])}</td>
                    <td>
                      <span className={d.shareCell}>
                        <span className={d.bar} aria-hidden="true">
                          <span style={{ width: `${pct}%` }} />
                        </span>
                        {fill(t.pct, { n: pct })}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
      <p className={v.hint}>{fields}</p>
    </div>
  );
}

function ActivityTable({ days, t, nf, lang }: { days: ActivityDay[]; t: T; nf: Intl.NumberFormat; lang: Locale }) {
  const a = t.activity;
  const cols = ["registrations", "requests", "messages", "lessons", "complaints", "decisions"] as const;
  const totals = cols.map((c) => [a[c], days.reduce((x, day) => x + day[c], 0)] as [string, number]);
  const max = Math.max(1, ...days.map((day) => day.registrations));
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium", timeZone: "UTC" });
  return (
    <>
      <h3 className={d.caption}>{a.totals}</h3>
      <Stats items={totals} nf={nf} />
      <h3 id="activity-days" className={d.caption}>
        {a.byDay}
      </h3>
      {/* Keyboard users can scroll the table: the region is focusable and named after its heading. */}
      <div className={d.scroll} role="region" aria-labelledby="activity-days" tabIndex={0}>
        <table className={d.table}>
          <thead>
            <tr>
              <th scope="col">{a.date}</th>
              {cols.map((c) => (
                <th key={c} scope="col" className={d.num}>
                  {a[c]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...days].reverse().map((day) => (
              <tr key={day.day}>
                <th scope="row">
                  <time dateTime={day.day}>{date.format(new Date(`${day.day}T00:00:00Z`))}</time>
                </th>
                {cols.map((c) => (
                  <td key={c} className={d.num}>
                    {c === "registrations" ? (
                      <span className={d.shareCell}>
                        <span className={d.bar} aria-hidden="true">
                          <span style={{ width: `${share(day.registrations, max)}%` }} />
                        </span>
                        {nf.format(day[c])}
                      </span>
                    ) : (
                      nf.format(day[c])
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Link to the dashboard with the given query, keeping the rest, and jumping to a section. */
function link(here: string, q: DashboardQuery, change: Partial<DashboardQuery>, anchor: string): string {
  const x = { ...q, ...change };
  const p = new URLSearchParams();
  if (x.period !== 30) p.set("period", String(x.period));
  if (x.orgStatus) p.set("status", x.orgStatus);
  if (x.orgType) p.set("type", x.orgType);
  if (x.orgCity) p.set("city", x.orgCity);
  if (x.orgPage > 1) p.set("page", String(x.orgPage));
  const qs = p.toString();
  return `${here}${qs ? `?${qs}` : ""}#${anchor}`;
}

async function DashboardBody({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  const q = parseDashboardQuery(await searchParams);
  const here = `/${lang}/admin`;
  const user = await adminOnly(lang, here);
  const m = getMessages(lang);
  const t = m.admin.dashboard;
  const nf = new Intl.NumberFormat(localeNames[lang].numbers);
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium" });

  const [overview, profiles, completeness, activity, orgs, categories] = await Promise.all([
    settle(getOverview()),
    settle(getProfileStats()),
    settle(getCompleteness()),
    settle(getActivity(q.period)),
    settle(listOrganizations(q)),
    settle(categoryNames()),
  ]);

  const none = t.notSpecified;
  const city = (k: string) => label(m.search.cities, k, none);
  const gender = (k: string) => (k === "male" || k === "female" ? m.onboarding.gender[k] : none);
  const rows = (list: Count[], name: (k: string) => string) => list.map((c) => ({ label: name(c.key), n: c.n }));
  const category = (k: string) => {
    const names = categories?.get(k);
    return names ? (names[lang] ?? names.ru ?? k) : k;
  };
  const orgCities = profiles ? profiles.organizations.byCity.map((c) => c.key) : q.orgCity ? [q.orgCity] : [];
  const contents: [string, string][] = [
    ["overview", t.overview.title],
    ["profiles", t.profiles.title],
    ["completeness", t.completeness.title],
    ["activity", t.activity.title],
    ["organizations", t.orgs.title],
  ];

  return (
    <Frame lang={lang} user={user} section="dashboard" m={m}>
      <nav aria-label={t.contentsLabel} className={d.contents}>
        <ul>
          {contents.map(([id, title]) => (
            <li key={id}>
              <a href={`#${id}`}>{title}</a>
            </li>
          ))}
        </ul>
      </nav>
      <p className={v.hint}>{t.privacyNote}</p>

      <Section id="overview" title={t.overview.title}>
        {overview ? (
          <>
            <Stats
              nf={nf}
              items={[
                [t.overview.users, overview.users.total],
                [t.overview.requests, overview.requests.total],
                [t.overview.messages, overview.messages],
                [t.overview.lessonsActive, overview.lessons.active],
                [t.overview.lessonsCancelled, overview.lessons.cancelled],
                [t.overview.children, overview.children],
                [t.overview.complaintsOpen, overview.complaints.open],
                [t.overview.complaintsTotal, overview.complaints.total],
                [t.overview.emailUnverified, overview.users.emailUnverified],
                [t.overview.noEmail, overview.users.noEmail],
                [t.overview.courses, t.overview.coursesNone],
              ]}
            />
            <p className={v.hint}>{t.overview.childrenNote}</p>
            <h3 className={d.caption}>{t.sessions.title}</h3>
            <Stats
              nf={nf}
              items={[
                [t.sessions.active, overview.sessions.active],
                [t.sessions.d1, overview.sessions.users1d],
                [t.sessions.d7, overview.sessions.users7d],
                [t.sessions.d30, overview.sessions.users30d],
              ]}
            />
            <p className={v.hint}>{t.sessions.note}</p>
            <div className={d.grid}>
              <Breakdown id="ov-kind" caption={t.overview.byKind} rows={rows(overview.users.byKind, (k) => label(m.accountRoles.kinds, k, none))} t={t} nf={nf} />
              <Breakdown id="ov-status" caption={t.overview.byStatus} rows={rows(overview.users.byStatus, (k) => label(m.admin.statuses, k, none))} t={t} nf={nf} />
              <Breakdown id="ov-role" caption={t.overview.byRole} rows={rows(overview.users.byRole, (k) => label(m.accountRoles.names, k, none))} t={t} nf={nf} />
              <Breakdown id="ov-req" caption={t.overview.requestsByStatus} rows={rows(overview.requests.byStatus, (k) => label(m.requests.statuses, k, none))} t={t} nf={nf} />
            </div>
          </>
        ) : (
          <Failed t={t} />
        )}
      </Section>

      <Section id="profiles" title={t.profiles.title}>
        {profiles ? (
          <>
            <h3 className={d.group}>{t.profiles.specialists}</h3>
            <Stats
              nf={nf}
              items={[
                [t.profiles.total, profiles.specialists.total],
                [t.profiles.published, profiles.specialists.published],
                [t.profiles.demo, profiles.specialists.demo],
              ]}
            />
            <div className={d.grid}>
              <Breakdown id="sp-cat" caption={t.profiles.byCategory} rows={rows(profiles.specialists.byCategory, category)} t={t} nf={nf} />
              <Breakdown id="sp-city" caption={t.profiles.byCity} rows={rows(profiles.specialists.byCity, city)} t={t} nf={nf} />
              <Breakdown id="sp-status" caption={t.profiles.byStatus} rows={rows(profiles.specialists.byStatus, (k) => label(m.onboarding.statuses, k, none))} t={t} nf={nf} />
              <Breakdown id="sp-gender" caption={t.profiles.byGender} rows={rows(profiles.specialists.byGender, gender)} t={t} nf={nf} />
            </div>

            <h3 className={d.group}>{t.profiles.parents}</h3>
            <Stats
              nf={nf}
              items={[
                [t.profiles.total, profiles.parents.total],
                [t.profiles.withQuestionnaire, profiles.parents.withQuestionnaire],
                [t.profiles.withChildren, profiles.parents.withChildren],
              ]}
            />
            <div className={d.grid}>
              <Breakdown id="pa-city" caption={t.profiles.byCity} rows={rows(profiles.parents.byCity, city)} t={t} nf={nf} />
              <Breakdown id="pa-gender" caption={t.profiles.byGender} rows={rows(profiles.parents.byGender, gender)} t={t} nf={nf} />
              <Breakdown id="pa-rel" caption={t.profiles.byRelation} rows={rows(profiles.parents.byRelation, (k) => label(m.onboarding.parentQ.relations, k, none))} t={t} nf={nf} />
            </div>

            <h3 className={d.group}>{t.profiles.organizations}</h3>
            <Stats nf={nf} items={[[t.profiles.total, profiles.organizations.total]]} />
            <div className={d.grid}>
              <Breakdown id="or-type" caption={t.profiles.byType} rows={rows(profiles.organizations.byType, (k) => label(m.onboarding.orgTypes, k, none))} t={t} nf={nf} />
              <Breakdown id="or-city" caption={t.profiles.byCity} rows={rows(profiles.organizations.byCity, city)} t={t} nf={nf} />
              <Breakdown id="or-status" caption={t.profiles.byOrgStatus} rows={rows(profiles.organizations.byStatus, (k) => label(m.organizations.statuses, k, none))} t={t} nf={nf} />
            </div>
          </>
        ) : (
          <Failed t={t} />
        )}
      </Section>

      <Section id="completeness" title={t.completeness.title}>
        <p className={d.lead}>{t.completeness.intro}</p>
        {completeness ? (
          <div className={d.grid}>
            <CompletenessTable id="cp-spec" caption={t.profiles.specialists} fields={fill(t.completeness.fields.specialist, { n: COMPLETENESS_FIELDS.specialist })} s={completeness.specialists} t={t} nf={nf} />
            <CompletenessTable id="cp-par" caption={t.profiles.parents} fields={fill(t.completeness.fields.parent, { n: COMPLETENESS_FIELDS.parent })} s={completeness.parents} t={t} nf={nf} />
            <CompletenessTable id="cp-org" caption={t.profiles.organizations} fields={fill(t.completeness.fields.organization, { n: COMPLETENESS_FIELDS.organization })} s={completeness.organizations} t={t} nf={nf} />
          </div>
        ) : (
          <Failed t={t} />
        )}
      </Section>

      <Section id="activity" title={t.activity.title}>
        <form method="get" action={`${here}#activity`} className={d.form}>
          <div className={v.field}>
            <label htmlFor="dash-period">{t.activity.period}</label>
            <select id="dash-period" name="period" className={v.input} defaultValue={String(q.period)}>
              {DASHBOARD_PERIODS.map((p) => (
                <option key={p} value={p}>
                  {fill(t.activity.days, { n: p })}
                </option>
              ))}
            </select>
          </div>
          {q.orgStatus ? <input type="hidden" name="status" value={q.orgStatus} /> : null}
          {q.orgType ? <input type="hidden" name="type" value={q.orgType} /> : null}
          {q.orgCity ? <input type="hidden" name="city" value={q.orgCity} /> : null}
          <button type="submit" className={requests.primary}>
            {t.activity.apply}
          </button>
        </form>
        {activity ? <ActivityTable days={activity} t={t} nf={nf} lang={lang} /> : <Failed t={t} />}
      </Section>

      <Section id="organizations" title={t.orgs.title}>
        <p className={d.lead}>{t.orgs.intro}</p>
        <form method="get" action={`${here}#organizations`} className={d.form} role="search" aria-label={t.orgs.filtersLabel}>
          {q.period !== 30 ? <input type="hidden" name="period" value={q.period} /> : null}
          <div className={v.field}>
            <label htmlFor="org-status">{t.orgs.status}</label>
            <select id="org-status" name="status" className={v.input} defaultValue={q.orgStatus ?? ""}>
              <option value="">{t.orgs.any}</option>
              {ORG_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {m.organizations.statuses[s]}
                </option>
              ))}
            </select>
          </div>
          <div className={v.field}>
            <label htmlFor="org-type">{t.orgs.type}</label>
            <select id="org-type" name="type" className={v.input} defaultValue={q.orgType ?? ""}>
              <option value="">{t.orgs.any}</option>
              {ORG_TYPES.map((s) => (
                <option key={s} value={s}>
                  {m.onboarding.orgTypes[s]}
                </option>
              ))}
            </select>
          </div>
          <div className={v.field}>
            <label htmlFor="org-city">{t.orgs.city}</label>
            <select id="org-city" name="city" className={v.input} defaultValue={q.orgCity ?? ""}>
              <option value="">{t.orgs.any}</option>
              {orgCities.map((c) => (
                <option key={c} value={c}>
                  {city(c)}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className={requests.primary}>
            {t.orgs.apply}
          </button>
          <a href={link(here, q, { orgStatus: null, orgType: null, orgCity: null, orgPage: 1 }, "organizations")} className={v.link}>
            {t.orgs.reset}
          </a>
        </form>
        {orgs ? (
          <>
            <p className={cabinet.muted} role="status">
              {fill(t.orgs.total, { n: nf.format(orgs.total) })}
            </p>
            {orgs.rows.length === 0 ? (
              <p className={cabinet.muted}>{t.orgs.empty}</p>
            ) : (
              <div className={d.scroll} role="region" aria-labelledby="org-caption" tabIndex={0}>
                <table className={d.table}>
                  <caption id="org-caption" className={d.tableCaption}>
                    {t.orgs.tableCaption}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">{t.orgs.name}</th>
                      <th scope="col">{t.orgs.type}</th>
                      <th scope="col">{t.orgs.city}</th>
                      <th scope="col">{t.orgs.status}</th>
                      <th scope="col" className={d.num}>
                        {t.orgs.filled}
                      </th>
                      <th scope="col">{t.orgs.owner}</th>
                      <th scope="col">{t.orgs.updated}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orgs.rows.map((o) => (
                      <tr key={o.id}>
                        <th scope="row">
                          <a href={`/${lang}/moderation/organizations/${o.id}`} aria-label={fill(t.orgs.openCase, { name: o.name })}>
                            {o.name}
                          </a>
                        </th>
                        <td>{label(m.onboarding.orgTypes, o.orgType, none)}</td>
                        <td>{city(o.city)}</td>
                        <td>{label(m.organizations.statuses, o.status, none)}</td>
                        <td className={d.num}>{fill(t.pct, { n: completenessPct(o.filled, COMPLETENESS_FIELDS.organization) })}</td>
                        <td>
                          <a href={`/${lang}/admin/users/${o.ownerId}`} aria-label={fill(t.orgs.ownerCardOf, { name: o.name })}>
                            {t.orgs.ownerCard}
                          </a>
                          {o.ownerStatus === "suspended" ? <span className={v.badge}> {m.admin.statuses.suspended}</span> : null}
                        </td>
                        <td>
                          <time dateTime={o.updatedAt.toISOString()}>{date.format(o.updatedAt)}</time>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <OrgPager t={t} m={m.admin} page={q.orgPage} total={orgs.total} href={(p) => link(here, q, { orgPage: p }, "organizations")} />
          </>
        ) : (
          <Failed t={t} />
        )}
      </Section>
      <ScrollToHash />
    </Frame>
  );
}

function OrgPager({ t, m, page, total, href }: { t: T; m: Messages["admin"]; page: number; total: number; href: (p: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / ORG_PAGE_SIZE));
  if (pages <= 1) return null;
  return (
    <nav aria-label={t.orgs.pagesLabel} className={v.pager}>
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

export const AdminDashboardPage = ({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) => {
  const m = getMessages(lang);
  return (
    <>
      <a className="skip-link" href="#main">
        {m.common.skipToContent}
      </a>
      <Suspense
        fallback={
          <p role="status" className={d.loading}>
            {m.admin.dashboard.loading}
          </p>
        }
      >
        <DashboardBody lang={lang} searchParams={searchParams} />
      </Suspense>
    </>
  );
};
