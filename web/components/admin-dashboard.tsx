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
import { adminOnly, Frame, loadAttention, Pager } from "./admin-pages";
import { ArrowIcon } from "./icons";
import { ScrollToHash } from "./scroll-to-hash";
import a from "./admin.module.css";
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
    <section id={id} aria-labelledby={`${id}-title`} className={`${a.panel} ${d.section}`} style={{ marginTop: 0 }}>
      <h2 id={`${id}-title`} className={a.panelTitle}>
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

type P = Messages["admin"]["panel"];

/** A count per value with its share, as a bar list; the table keeps the numbers readable by screen readers. */
function Breakdown({ id, caption, rows, t, nf }: { id: string; caption: string; rows: { label: string; n: number }[]; t: T; nf: Intl.NumberFormat }) {
  const total = rows.reduce((x, r) => x + r.n, 0);
  return (
    <div className={d.block}>
      <h3 id={id} className={d.caption}>
        {caption}
      </h3>
      {rows.length === 0 || total === 0 ? (
        <p className={cabinet.muted}>{t.empty}</p>
      ) : (
        <table className={a.barTable} aria-labelledby={id}>
          <thead className="sr-only">
            <tr>
              <th scope="col">{t.value}</th>
              <th scope="col">{t.count}</th>
              <th scope="col">{t.share}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const pct = share(r.n, total);
              return (
                <tr key={`${r.label}-${i}`}>
                  <th scope="row">{r.label}</th>
                  <td className={a.barValue}>{nf.format(r.n)}</td>
                  <td className={a.barShare}>
                    <span className={a.barTrack} aria-hidden="true">
                      <span style={{ width: `${Math.max(pct, r.n > 0 ? 1 : 0)}%` }} />
                    </span>
                    {fill(t.pct, { n: pct })}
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

/** One hue, light to dark: the ramp passes the ordinal checks (monotone lightness, light end >= 2:1 on white). */
const BAND_COLORS = ["#8fafe0", "#5a88cf", "#2b5aa8", "#0f2a5c"] as const;

/** Average completeness, a stacked bar of the four bands and a legend that carries every number. */
function CompletenessTable({ id, caption, fields, s, t, c, nf }: { id: string; caption: string; fields: string; s: CompletenessSummary; t: T; c: P["chart"]; nf: Intl.NumberFormat }) {
  return (
    <div className={d.block}>
      <h3 id={id} className={d.caption}>
        {caption}
      </h3>
      {s.total === 0 ? (
        <p className={cabinet.muted}>{t.empty}</p>
      ) : (
        <>
          <p className={a.bigNumber}>
            {fill(t.pct, { n: s.average })}
            <span className={a.sub}>{fill(t.completeness.average, { n: s.average, total: nf.format(s.total) })}</span>
          </p>
          <div className={a.stack100} aria-hidden="true">
            {COMPLETENESS_BANDS.map((b, i) =>
              s.bands[b] > 0 ? <span key={b} style={{ flexGrow: s.bands[b], background: BAND_COLORS[i] }} /> : null,
            )}
          </div>
          <ul className={a.legend} aria-label={c.bandsLabel}>
            {COMPLETENESS_BANDS.map((b, i) => (
              <li key={b}>
                <span className={a.swatch} style={{ background: BAND_COLORS[i] }} aria-hidden="true" />
                <span>{t.completeness.bands[b]}</span>
                <span className={a.legendValue}>
                  {nf.format(s.bands[b])} · {fill(t.pct, { n: share(s.bands[b], s.total) })}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className={v.hint}>{fields}</p>
    </div>
  );
}

const METRICS = ["registrations", "requests", "messages", "lessons", "complaints", "decisions"] as const;
type Metric = (typeof METRICS)[number];
const parseMetric = (raw: string | string[] | undefined): Metric => {
  const x = Array.isArray(raw) ? raw[0] : raw;
  return (METRICS as readonly string[]).includes(x ?? "") ? (x as Metric) : "registrations";
};

/** Round axis steps (1, 2, 5 × 10^k) so that the top tick is a clean number above the maximum. */
function ticks(max: number): number[] {
  const raw = Math.max(1, max / 4);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? raw;
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let x = 0; x <= top + step / 2; x += step) out.push(Math.round(x));
  return out;
}

/**
 * Activity: one tile per measure (its total for the period, a link that puts it on the chart), the chosen measure as
 * columns by day, and the full day-by-day table folded away. The chart is a picture of the table: hidden from
 * screen readers, which get the written summary and the table.
 */
function Activity({ days, metric, period, t, p, nf, lang, href }: {
  days: ActivityDay[]; metric: Metric; period: number; t: T; p: P; nf: Intl.NumberFormat; lang: Locale; href: (period: number, metric: Metric) => string;
}) {
  const x = t.activity;
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium", timeZone: "UTC" });
  const short = new Intl.DateTimeFormat(localeNames[lang].numbers, { day: "numeric", month: "short", timeZone: "UTC" });
  const dayDate = (day: string) => new Date(`${day}T00:00:00Z`);
  const total = (c: Metric) => days.reduce((sum, day) => sum + day[c], 0);
  const sum = total(metric);
  const peak = days.reduce<ActivityDay | null>((best, day) => (!best || day[metric] > best[metric] ? day : best), null);
  const max = peak ? peak[metric] : 0;
  const scale = ticks(max);
  const top = scale.at(-1) || 1;

  return (
    <>
      <nav aria-label={x.period} className={a.segmented}>
        {DASHBOARD_PERIODS.map((n) => (
          <a key={n} href={href(n, metric)} aria-current={n === period ? "page" : undefined}>
            {fill(x.days, { n })}
          </a>
        ))}
      </nav>

      <h3 className={d.caption}>{x.totals}</h3>
      <ul className={a.metrics} aria-label={p.chart.metric}>
        {METRICS.map((c) => (
          <li key={c}>
            <a href={href(period, c)} className={a.metric} aria-current={c === metric ? "true" : undefined}>
              <span className={a.metricValue}>{nf.format(total(c))}</span>
              <span className={a.metricName}>{x[c]}</span>
            </a>
          </li>
        ))}
      </ul>

      <h3 className={d.caption}>{fill(p.chart.chartTitle, { metric: x[metric] })}</h3>
      {sum === 0 || !peak ? (
        <p className={cabinet.muted}>{p.chart.empty}</p>
      ) : (
        <>
          <div className={a.chart} aria-hidden="true">
            <div className={a.plot}>
              {scale.map((tick) => (
                <div key={tick} className={a.gridline} style={{ bottom: `${(tick / top) * 100}%` }}>
                  <span>{nf.format(tick)}</span>
                </div>
              ))}
              <div className={a.columns}>
                {days.map((day) => (
                  <div key={day.day} className={a.column} title={fill(p.chart.perDay, { date: date.format(dayDate(day.day)), n: nf.format(day[metric]) })}>
                    <span style={{ height: `${(day[metric] / top) * 100}%`, minHeight: day[metric] > 0 ? 3 : 0 }} />
                  </div>
                ))}
              </div>
            </div>
            <div className={a.xaxis}>
              <span>{short.format(dayDate(days[0].day))}</span>
              <span>{short.format(dayDate(days[days.length - 1].day))}</span>
            </div>
          </div>
          <p className={a.hint}>
            {fill(p.chart.summary, { metric: x[metric], n: period, total: nf.format(sum), max: nf.format(max), date: date.format(dayDate(peak.day)) })}
          </p>
        </>
      )}

      <details className={a.more}>
        <summary>{p.activityDays}</summary>
        <h3 id="activity-days" className={d.caption}>
          {x.byDay}
        </h3>
        {/* Keyboard users can scroll the table: the region is focusable and named after its heading. */}
        <div className={d.scroll} role="region" aria-labelledby="activity-days" tabIndex={0}>
          <table className={d.table}>
            <thead>
              <tr>
                <th scope="col">{x.date}</th>
                {METRICS.map((c) => (
                  <th key={c} scope="col" className={d.num}>
                    {x[c]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...days].reverse().map((day) => (
                <tr key={day.day}>
                  <th scope="row">
                    <time dateTime={day.day}>{date.format(dayDate(day.day))}</time>
                  </th>
                  {METRICS.map((c) => (
                    <td key={c} className={d.num}>
                      {nf.format(day[c])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

/** Link to a page with the given query, keeping the rest, optionally jumping to a section. */
function link(here: string, q: DashboardQuery, change: Partial<DashboardQuery>, anchor = ""): string {
  const x = { ...q, ...change };
  const p = new URLSearchParams();
  if (x.period !== 30) p.set("period", String(x.period));
  if (x.orgStatus) p.set("status", x.orgStatus);
  if (x.orgType) p.set("type", x.orgType);
  if (x.orgCity) p.set("city", x.orgCity);
  if (x.orgPage > 1) p.set("page", String(x.orgPage));
  const qs = p.toString();
  return `${here}${qs ? `?${qs}` : ""}${anchor ? `#${anchor}` : ""}`;
}

/** The administrator's start page: what waits for a decision, the key figures and recent activity. */
async function HomeBody({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  const query = await searchParams;
  const q = parseDashboardQuery(query);
  const metric = parseMetric(query.metric);
  const here = `/${lang}/admin`;
  const user = await adminOnly(lang, here);
  const m = getMessages(lang);
  const t = m.admin.dashboard;
  const p = m.admin.panel;
  const nf = new Intl.NumberFormat(localeNames[lang].numbers);
  const href = (period: number, c: Metric) => {
    const s = new URLSearchParams();
    if (period !== 30) s.set("period", String(period));
    if (c !== "registrations") s.set("metric", c);
    const qs = s.toString();
    return `${here}${qs ? `?${qs}` : ""}#activity`;
  };

  const [attention, overview, profiles, activity] = await Promise.all([
    loadAttention(),
    settle(getOverview()),
    settle(getProfileStats()),
    settle(getActivity(q.period)),
  ]);
  const queues = attention
    ? ([
        ["specialists", p.attention.specialists, attention.specialists, `/${lang}/moderation`],
        ["organizations", p.attention.organizations, attention.organizations, `/${lang}/moderation/organizations`],
        ["complaints", p.attention.complaints, attention.complaints, `/${lang}/moderation/complaints`],
      ] as const)
    : null;
  const added = (c: Metric) => (activity ? activity.reduce((sum, day) => sum + day[c], 0) : null);
  const delta = (n: number | null) =>
    n === null ? null : n > 0 ? fill(p.chart.delta, { n: nf.format(n), days: q.period }) : fill(p.chart.noDelta, { days: q.period });

  return (
    <Frame lang={lang} user={user} section="home" m={m}>
      <Section id="attention" title={p.attention.title}>
        {queues ? (
          <ul className={a.tiles} style={{ marginTop: 16 }}>
            {queues.map(([key, text, n, to]) => (
              <li key={key}>
                <a href={to} className={`${a.tile} ${n > 0 ? a.tileWaiting : ""}`}>
                  <span className={a.tileNumber}>{nf.format(n)}</span>
                  <span className={a.tileLabel}>{text}</span>
                  {n > 0 ? (
                    <span className={a.tileAction}>
                      {p.attention.open} <ArrowIcon className={a.arrow} />
                    </span>
                  ) : (
                    <span className={a.tileClear}>{p.attention.clear}</span>
                  )}
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <Failed t={t} />
        )}
      </Section>

      <Section id="key" title={p.key.title}>
        {overview && profiles ? (
          <dl className={a.figures} style={{ marginTop: 16 }}>
            {(
              [
                [p.key.users, overview.users.total, delta(added("registrations"))],
                [p.key.specialists, profiles.specialists.published, null],
                [p.key.requests, overview.requests.total, delta(added("requests"))],
                [p.key.active7, overview.sessions.users7d, null],
              ] as const
            ).map(([k, n, change]) => (
              <div key={k} className={a.figure}>
                <dt>{k}</dt>
                <dd>{nf.format(n)}</dd>
                {change ? <dd className={a.delta}>{change}</dd> : null}
              </div>
            ))}
          </dl>
        ) : (
          <Failed t={t} />
        )}
      </Section>

      <Section id="activity" title={t.activity.title}>
        {activity ? <Activity days={activity} metric={metric} period={q.period} t={t} p={p} nf={nf} lang={lang} href={href} /> : <Failed t={t} />}
      </Section>

      <a href={`/${lang}/admin/stats`} className={`${a.panel} ${a.next}`}>
        <span>
          <span className={a.nextTitle}>{p.statsLink}</span>
          <span className={a.sub}>{p.statsLinkHint}</span>
        </span>
        <ArrowIcon className={a.arrow} />
      </a>
      <ScrollToHash />
    </Frame>
  );
}

/** Detailed statistics: users, profiles and how complete they are. Totals only, no personal data. */
async function StatsBody({ lang }: { lang: Locale }) {
  const here = `/${lang}/admin/stats`;
  const user = await adminOnly(lang, here);
  const m = getMessages(lang);
  const t = m.admin.dashboard;
  const nf = new Intl.NumberFormat(localeNames[lang].numbers);

  const [overview, profiles, completeness, categories] = await Promise.all([
    settle(getOverview()),
    settle(getProfileStats()),
    settle(getCompleteness()),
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
  const contents: [string, string][] = [
    ["overview", t.overview.title],
    ["profiles", t.profiles.title],
    ["completeness", t.completeness.title],
  ];

  return (
    <Frame lang={lang} user={user} section="stats" m={m}>
      <nav aria-label={t.contentsLabel} className={d.contents}>
        <ul style={{ margin: 0 }}>
          {contents.map(([id, title]) => (
            <li key={id}>
              <a href={`#${id}`}>{title}</a>
            </li>
          ))}
        </ul>
      </nav>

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
            <CompletenessTable id="cp-spec" caption={t.profiles.specialists} fields={fill(t.completeness.fields.specialist, { n: COMPLETENESS_FIELDS.specialist })} s={completeness.specialists} t={t} c={m.admin.panel.chart} nf={nf} />
            <CompletenessTable id="cp-par" caption={t.profiles.parents} fields={fill(t.completeness.fields.parent, { n: COMPLETENESS_FIELDS.parent })} s={completeness.parents} t={t} c={m.admin.panel.chart} nf={nf} />
            <CompletenessTable id="cp-org" caption={t.profiles.organizations} fields={fill(t.completeness.fields.organization, { n: COMPLETENESS_FIELDS.organization })} s={completeness.organizations} t={t} c={m.admin.panel.chart} nf={nf} />
          </div>
        ) : (
          <Failed t={t} />
        )}
      </Section>
      <ScrollToHash />
    </Frame>
  );
}

/** Every organization with its status and how complete its profile is. */
async function OrganizationsBody({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  const q = parseDashboardQuery(await searchParams);
  const here = `/${lang}/admin/organizations`;
  const user = await adminOnly(lang, here);
  const m = getMessages(lang);
  const t = m.admin.dashboard;
  const nf = new Intl.NumberFormat(localeNames[lang].numbers);
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium" });

  const [profiles, orgs] = await Promise.all([settle(getProfileStats()), settle(listOrganizations(q))]);
  const none = t.notSpecified;
  const city = (k: string) => label(m.search.cities, k, none);
  const orgCities = profiles ? profiles.organizations.byCity.map((c) => c.key) : q.orgCity ? [q.orgCity] : [];

  return (
    <Frame lang={lang} user={user} section="organizations" m={m}>
      <form method="get" action={here} className={a.panel} role="search" aria-label={t.orgs.filtersLabel}>
        <div className={a.filters}>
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
          <div className={a.filterButtons}>
            <button type="submit" className={requests.primary}>
              {t.orgs.apply}
            </button>
            <a href={here} className={v.link}>
              {t.orgs.reset}
            </a>
          </div>
        </div>
      </form>

      {orgs ? (
        <section className={a.panel} aria-labelledby="org-total">
          <div className={a.panelHead}>
            <p id="org-total" className={a.total} role="status">
              {fill(t.orgs.total, { n: nf.format(orgs.total) })}
            </p>
            <p className={a.hint}>{t.orgs.intro}</p>
          </div>
          {orgs.rows.length === 0 ? (
            <p className={cabinet.muted}>{t.orgs.empty}</p>
          ) : (
            <div className={a.scroll} role="region" aria-labelledby="org-caption" tabIndex={0}>
              <table className={a.table}>
                <caption id="org-caption" className="sr-only">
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
                        <a href={`/${lang}/moderation/organizations/${o.id}`} className={a.name} aria-label={fill(t.orgs.openCase, { name: o.name })}>
                          {o.name}
                        </a>
                      </th>
                      <td>{label(m.onboarding.orgTypes, o.orgType, none)}</td>
                      <td>{city(o.city)}</td>
                      <td>
                        <span className={`${a.chip} ${a.chipMuted}`}>{label(m.organizations.statuses, o.status, none)}</span>
                      </td>
                      <td className={d.num}>{fill(t.pct, { n: completenessPct(o.filled, COMPLETENESS_FIELDS.organization) })}</td>
                      <td>
                        <a href={`/${lang}/admin/users/${o.ownerId}`} aria-label={fill(t.orgs.ownerCardOf, { name: o.name })}>
                          {t.orgs.ownerCard}
                        </a>
                        {o.ownerStatus === "suspended" ? <span className={`${a.chip} ${a.chipStop}`}> {m.admin.statuses.suspended}</span> : null}
                      </td>
                      <td className={a.nowrap}>
                        <time dateTime={o.updatedAt.toISOString()}>{date.format(o.updatedAt)}</time>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <Failed t={t} />
      )}
      {orgs ? <Pager m={m.admin} label={t.orgs.pagesLabel} size={ORG_PAGE_SIZE} page={q.orgPage} total={orgs.total} href={(x) => link(here, q, { orgPage: x })} /> : null}
    </Frame>
  );
}

function Page({ lang, children }: { lang: Locale; children: ReactNode }) {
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
        {children}
      </Suspense>
    </>
  );
}

export const AdminDashboardPage = ({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) => (
  <Page lang={lang}>
    <HomeBody lang={lang} searchParams={searchParams} />
  </Page>
);

export const AdminStatsPage = ({ lang }: { lang: Locale }) => (
  <Page lang={lang}>
    <StatsBody lang={lang} />
  </Page>
);

export const AdminOrganizationsPage = ({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) => (
  <Page lang={lang}>
    <OrganizationsBody lang={lang} searchParams={searchParams} />
  </Page>
);

