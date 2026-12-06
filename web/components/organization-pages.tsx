import { isOrganization } from "@/lib/auth/roles";
import { notFound, redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { getOrganization, ORG_PAGE_SIZE, ownOrganization, searchOrganizations, type OrgFilters } from "@/lib/cabinet/service";
import { canSubmitOrganization, canEditOrganization } from "@/lib/cabinet/validate";
import { allow } from "@/lib/auth/rate-limit";
import { getSessionUser, type SessionUser } from "@/lib/auth/session";
import { isCity } from "@/lib/geo";
import { getMessages, type Locale, type Messages } from "@/lib/i18n";
import { AppHeader } from "./app-header";
import { ArrowIcon } from "./icons";
import { OrganizationForm } from "./cabinet-forms";
import { ResendVerification } from "./resend-verification";
import cabinet from "./cabinet.module.css";
import requests from "./requests.module.css";
import v from "./verification.module.css";
import { CityOptions } from "./city-options";

type Query = Record<string, string | string[] | undefined>;
const first = (x: string | string[] | undefined) => (Array.isArray(x) ? x[x.length - 1] : x);
const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
const ORG_TYPES = ["school", "center", "ngo", "other"];

async function signedIn(lang: Locale, here: string): Promise<SessionUser> {
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(here)}`);
  return user;
}

function Top({ title, subtitle, eyebrow }: { title: string; subtitle: string; eyebrow: string }) {
  return (
    <header className={cabinet.top}>
      <div>
        <p className={cabinet.eyebrow}>{eyebrow}</p>
        <h1 className={cabinet.hello}>{title}</h1>
        <p className={cabinet.subtitle}>{subtitle}</p>
      </div>
    </header>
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

/** Multi-line text as paragraphs-with-line-breaks (escaped by React). */
const Text = ({ value, empty }: { value: string; empty: string }) => <p style={{ whiteSpace: "pre-line", overflowWrap: "anywhere", marginTop: 8 }}>{value || empty}</p>;

// ---------- Owner cabinet ----------

async function CabinetBody({ lang }: { lang: Locale }) {
  const here = `/${lang}/organization`;
  const user = await signedIn(lang, here);
  const m = getMessages(lang);
  const t = m.organizations;
  const header = <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="organization" />;
  if (!isOrganization(user)) {
    return (
      <>
        {header}
        <main id="main" className={cabinet.page}>
          <Top eyebrow={m.cabinet.eyebrow} title={t.cabinetTitle} subtitle={m.cabinet.staffNote} />
        </main>
      </>
    );
  }
  const org = await ownOrganization(user.id);
  const unverified = user.email !== null && !user.emailVerified;
  const status = org?.status ?? "draft";
  const warn = status === "rejected" || status === "blocked";
  return (
    <>
      {header}
      <main id="main" className={cabinet.page}>
        <Top eyebrow={m.cabinet.eyebrow} title={t.cabinetTitle} subtitle={t.cabinetSubtitle} />
        <div className={v.stack}>
          <section className={cabinet.card} aria-labelledby="org-status">
            <div className={cabinet.cardHead}>
              <h2 id="org-status" className={cabinet.cardTitle}>
                {t.statusTitle}
              </h2>
              <p className={cabinet.muted}>{t.statuses[status]}</p>
            </div>
            <p className={`${cabinet.note} ${warn ? cabinet.noteWarn : ""}`}>{t.statusNotes[status]}</p>
            {org?.statusReason && warn ? (
              <div className={v.reason}>
                <strong>{t.reasonLabel}</strong>
                {org.statusReason}
              </div>
            ) : null}
            {org ? (
              <a href={`/${lang}/organizations/${org.id}`} className={cabinet.linkAll}>
                {t.view} <ArrowIcon className={cabinet.arrow} />
              </a>
            ) : null}
          </section>
          <section className={cabinet.card} aria-labelledby="org-form">
            <h2 id="org-form" className={cabinet.cardTitle}>
              {t.cabinetTitle}
            </h2>
            {unverified ? (
              <div className={cabinet.note} style={{ marginTop: 16 }}>
                <p style={{ margin: "0 0 8px" }}>{t.verifyEmail}</p>
                <ResendVerification lang={lang} label={m.onboarding.resend} doneLabel={m.onboarding.resent} errorLabel={m.auth.errors.rate_limited} compact />
              </div>
            ) : null}
            <div className={v.section}>
              <OrganizationForm
                m={t}
                initial={{
                  name: org?.name ?? "", orgType: org?.orgType ?? "school", city: org?.city ?? "tashkent", description: org?.description ?? "",
                  address: org?.address ?? "", phone: org?.phone ?? "", website: org?.website ?? "", publicEmail: org?.publicEmail ?? "",
                  services: org?.services ?? "", programs: org?.programs ?? "",
                }}
                orgTypes={m.onboarding.orgTypes}
                cities={m.search.cities}
                countries={m.search.countries}
                audiences={org?.audiences ?? []}
                groups={m.badges.options.features}
                disabled={unverified || !canEditOrganization(status)}
                canSubmit={!!org && !unverified && canSubmitOrganization(status)}
              />
            </div>
          </section>
        </div>
      </main>
    </>
  );
}

// ---------- Public catalog ----------

function parseFilters(q: Query): OrgFilters {
  const page = Number(first(q.page));
  const city = first(q.city);
  const type = first(q.type);
  return {
    q: (first(q.q) ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80),
    city: isCity(city) ? city : null,
    orgType: ORG_TYPES.includes(type ?? "") ? (type as string) : null,
    page: Number.isInteger(page) && page >= 1 && page <= 1000 ? page : 1,
  };
}

async function CatalogBody({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  const f = parseFilters(await searchParams);
  const here = `/${lang}/organizations`;
  const user = await signedIn(lang, here);
  const m = getMessages(lang);
  const t = m.organizations;
  // Same protection as the specialist catalog: a script hammering the search is slowed down.
  if (!(await allow(`org-catalog:user:${user.id}`, 120, 60))) {
    return (
      <>
        <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="organizations" />
        <main id="main" className={cabinet.page}>
          <Top eyebrow={m.common.brand} title={t.catalogTitle} subtitle={t.catalogSubtitle} />
          <div role="alert" className={`${cabinet.note} ${cabinet.noteWarn} ${v.section}`}>
            <strong>{m.search.errorTitle}</strong> {m.search.errorText}
          </div>
        </main>
      </>
    );
  }
  const { rows, total } = await searchOrganizations(f);
  const pages = Math.max(1, Math.ceil(total / ORG_PAGE_SIZE));
  const href = (page: number) => {
    const p = new URLSearchParams();
    if (f.q) p.set("q", f.q);
    if (f.city) p.set("city", f.city);
    if (f.orgType) p.set("type", f.orgType);
    if (page > 1) p.set("page", String(page));
    const s = p.toString();
    return s ? `${here}?${s}` : here;
  };
  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="organizations" />
      <main id="main" className={cabinet.page}>
        <Top eyebrow={m.common.brand} title={t.catalogTitle} subtitle={t.catalogSubtitle} />
        <form method="get" action={here} role="search" className={`${cabinet.card} ${v.section}`}>
          <div className={v.filters}>
            <div className={v.field}>
              <label htmlFor="org-q">{t.searchLabel}</label>
              <input id="org-q" name="q" type="search" className={v.input} defaultValue={f.q} maxLength={80} />
            </div>
            <div className={v.field}>
              <label htmlFor="org-city">{t.city}</label>
              <select id="org-city" name="city" className={v.input} defaultValue={f.city ?? ""}>
                <option value="">{t.anyCity}</option>
                <CityOptions cities={m.search.cities} countries={m.search.countries} />
              </select>
            </div>
            <div className={v.field}>
              <label htmlFor="org-type">{t.type}</label>
              <select id="org-type" name="type" className={v.input} defaultValue={f.orgType ?? ""}>
                <option value="">{t.anyType}</option>
                {Object.entries(m.onboarding.orgTypes).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className={requests.buttons} style={{ marginTop: 16 }}>
            <button type="submit" className={requests.primary}>
              {t.apply}
            </button>
            <a href={here} className={v.link}>
              {t.reset}
            </a>
          </div>
        </form>
        <p className={`${cabinet.muted} ${v.section}`} role="status">
          {fill(t.total, { n: total })}
        </p>
        {rows.length === 0 ? (
          <p className={`${cabinet.muted} ${v.section}`}>{t.empty}</p>
        ) : (
          <ul className={requests.list}>
            {rows.map((o) => (
              <li key={o.id} className={requests.item}>
                <div className={requests.head}>
                  <p className={requests.who}>
                    <a href={`${here}/${o.id}`} aria-label={fill(t.open, { name: o.name })}>
                      {o.name}
                    </a>
                  </p>
                  <p className={requests.status}>{m.onboarding.orgTypes[o.orgType as keyof typeof m.onboarding.orgTypes] ?? o.orgType}</p>
                </div>
                <p className={v.hint} style={{ marginTop: 6 }}>
                  {m.search.cities[o.city as keyof typeof m.search.cities] ?? o.city}
                </p>
                {o.description ? <p style={{ marginTop: 8 }}>{o.description.length > 240 ? `${o.description.slice(0, 240)}…` : o.description}</p> : null}
              </li>
            ))}
          </ul>
        )}
        {pages > 1 ? (
          <nav aria-label={t.pagesLabel} className={v.pager}>
            {f.page > 1 ? (
              <a className={v.link} href={href(f.page - 1)}>
                {t.prev}
              </a>
            ) : null}
            <span>{fill(t.pageOf, { page: f.page, pages })}</span>
            {f.page < pages ? (
              <a className={v.link} href={href(f.page + 1)}>
                {t.next}
              </a>
            ) : null}
          </nav>
        ) : null}
      </main>
    </>
  );
}

// ---------- Public organization page ----------

async function OrgBody({ lang, id: idPromise }: { lang: Locale; id: Promise<string> }) {
  const id = await idPromise;
  const here = `/${lang}/organizations/${encodeURIComponent(id)}`;
  const user = await signedIn(lang, here);
  const org = await getOrganization(id, user);
  // Unknown, unapproved (to others) and malformed ids look the same.
  if (!org) notFound();
  const m: Messages = getMessages(lang);
  const t = m.organizations;
  const contacts: [string, ReactNode][] = [];
  if (org.address) contacts.push([t.address, org.address]);
  if (org.phone) contacts.push([t.phone, <a key="p" href={`tel:${org.phone}`}>{org.phone}</a>]);
  if (org.publicEmail) contacts.push([t.email, <a key="e" href={`mailto:${org.publicEmail}`}>{org.publicEmail}</a>]);
  if (org.website) contacts.push([t.website, <a key="w" href={org.website} rel="noopener noreferrer nofollow" target="_blank">{org.website}</a>]);
  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="organizations" />
      <main id="main" className={cabinet.page}>
        <p style={{ marginBottom: 20 }}>
          <a href={`/${lang}/organizations`} className={cabinet.linkAll} style={{ marginTop: 0 }}>
            <span aria-hidden="true">←</span> {t.back}
          </a>
        </p>
        {org.status !== "approved" ? (
          <p className={cabinet.note} role="status">
            {t.preview} ({t.statuses[org.status]})
          </p>
        ) : null}
        <Top
          eyebrow={m.onboarding.orgTypes[org.orgType as keyof typeof m.onboarding.orgTypes] ?? org.orgType}
          title={org.name}
          subtitle={m.search.cities[org.city as keyof typeof m.search.cities] ?? org.city}
        />
        <div className={`${v.two} ${v.section}`}>
          <div className={v.stack} style={{ marginTop: 0 }}>
            <section className={cabinet.card} aria-labelledby="o-about">
              <h2 id="o-about" className={cabinet.cardTitle}>{t.about}</h2>
              <Text value={org.description} empty={t.notFilled} />
            </section>
            <section className={cabinet.card} aria-labelledby="o-services">
              <h2 id="o-services" className={cabinet.cardTitle}>{t.services}</h2>
              <Text value={org.services} empty={t.notFilled} />
            </section>
            <section className={cabinet.card} aria-labelledby="o-programs">
              <h2 id="o-programs" className={cabinet.cardTitle}>{t.programs}</h2>
              <Text value={org.programs} empty={t.notFilled} />
            </section>
            {org.audiences.length > 0 ? (
              <section className={cabinet.card} aria-labelledby="o-audiences">
                <h2 id="o-audiences" className={cabinet.cardTitle}>{t.audiences}</h2>
                <ul style={{ margin: "12px 0 0", paddingLeft: 20 }}>
                  {org.audiences.map((a) => (
                    <li key={a}>{m.badges.options.features[a].name}</li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
          <aside className={cabinet.card} aria-labelledby="o-contacts">
            <h2 id="o-contacts" className={cabinet.cardTitle}>{t.contacts}</h2>
            {contacts.length === 0 ? (
              <p className={cabinet.muted} style={{ marginTop: 12 }}>{t.notFilled}</p>
            ) : (
              <dl className={v.facts}>
                {contacts.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </aside>
        </div>
      </main>
    </>
  );
}

export const OrganizationCabinetPage = ({ lang }: { lang: Locale }) => (
  <Shell lang={lang}>
    <CabinetBody lang={lang} />
  </Shell>
);
export const OrganizationsCatalogPage = ({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) => (
  <Shell lang={lang}>
    <CatalogBody lang={lang} searchParams={searchParams} />
  </Shell>
);
export const OrganizationProfilePage = ({ lang, id }: { lang: Locale; id: Promise<string> }) => (
  <Shell lang={lang}>
    <OrgBody lang={lang} id={id} />
  </Shell>
);
