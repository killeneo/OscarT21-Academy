import { isStaff } from "@/lib/auth/roles";
import { notFound, redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { getOrganization, organizationQueue } from "@/lib/cabinet/service";
import { orgModerationActions, type OrgStatus } from "@/lib/cabinet/validate";
import { getSessionUser, type SessionUser } from "@/lib/auth/session";
import { getMessages, localeNames, type Locale, type Messages } from "@/lib/i18n";
import { AppHeader } from "./app-header";
import { ModerationDecision } from "./moderation-decision";
import cabinet from "./cabinet.module.css";
import requests from "./requests.module.css";
import v from "./verification.module.css";

type Query = Record<string, string | string[] | undefined>;
const STATUSES: OrgStatus[] = ["pending", "approved", "rejected", "blocked", "draft"];
const first = (x: string | string[] | undefined) => (Array.isArray(x) ? x[0] : x);

async function staffOnly(lang: Locale, here: string): Promise<SessionUser> {
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(here)}`);
  if (!isStaff(user)) notFound();
  return user;
}

/** Switch between the specialist and the organization queues. */
export function ModerationSections({ lang, current, m }: { lang: Locale; current: "specialists" | "documents" | "organizations" | "requests" | "complaints"; m: Messages }) {
  const t = m.organizations.moderation;
  return (
    <nav aria-label={m.moderation.title}>
      <ul className={v.tabs}>
        <li>
          <a href={`/${lang}/moderation`} className={v.tab} aria-current={current === "specialists" ? "page" : undefined}>
            {t.tabSpecialists}
          </a>
        </li>
        <li>
          <a href={`/${lang}/moderation/documents`} className={v.tab} aria-current={current === "documents" ? "page" : undefined}>
            {m.moderation.tickets.tab}
          </a>
        </li>
        <li>
          <a href={`/${lang}/moderation/organizations`} className={v.tab} aria-current={current === "organizations" ? "page" : undefined}>
            {t.tabOrganizations}
          </a>
        </li>
        <li>
          <a href={`/${lang}/moderation/requests`} className={v.tab} aria-current={current === "requests" ? "page" : undefined}>
            {m.chat.moderation.tab}
          </a>
        </li>
        <li>
          <a href={`/${lang}/moderation/complaints`} className={v.tab} aria-current={current === "complaints" ? "page" : undefined}>
            {m.complaints.staff.tab}
          </a>
        </li>
      </ul>
    </nav>
  );
}

async function QueueBody({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) {
  const q = await searchParams;
  const raw = first(q.status);
  const status: OrgStatus = (STATUSES as string[]).includes(raw ?? "") ? (raw as OrgStatus) : "pending";
  const pageRaw = Number(first(q.page));
  const page = Number.isInteger(pageRaw) && pageRaw >= 1 && pageRaw <= 1000 ? pageRaw : 1;
  const here = `/${lang}/moderation/organizations`;
  const user = await staffOnly(lang, here);
  const m = getMessages(lang);
  const t = m.organizations;
  const { rows } = await organizationQueue(status, page);
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium" });
  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="moderation" />
      <main id="main" className={cabinet.page}>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{m.cabinet.eyebrow}</p>
            <h1 className={cabinet.hello}>{t.moderation.title}</h1>
          </div>
        </header>
        <ModerationSections lang={lang} current="organizations" m={m} />
        <nav aria-label={m.moderation.tabsLabel}>
          <ul className={v.tabs}>
            {STATUSES.map((s) => (
              <li key={s}>
                <a href={`${here}?status=${s}`} className={v.tab} aria-current={s === status ? "page" : undefined}>
                  {t.statuses[s]}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        {rows.length === 0 ? (
          <p className={`${cabinet.muted} ${v.section}`}>{t.moderation.empty}</p>
        ) : (
          <ul className={requests.list}>
            {rows.map((o) => (
              <li key={o.id} className={requests.item}>
                <div className={requests.head}>
                  <p className={requests.who}>
                    <a href={`${here}/${o.id}`}>{o.name}</a>
                  </p>
                  <p className={requests.status}>{t.statuses[o.status]}</p>
                </div>
                <p className={v.hint} style={{ marginTop: 6 }}>
                  {m.onboarding.orgTypes[o.orgType as keyof typeof m.onboarding.orgTypes] ?? o.orgType} · {m.search.cities[o.city as keyof typeof m.search.cities] ?? o.city}
                  {o.submittedAt ? ` · ${t.moderation.submittedAt}: ${date.format(o.submittedAt)}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  );
}

async function CaseBody({ lang, id: idPromise }: { lang: Locale; id: Promise<string> }) {
  const id = await idPromise;
  const here = `/${lang}/moderation/organizations/${encodeURIComponent(id)}`;
  const user = await staffOnly(lang, here);
  const org = await getOrganization(id, user);
  // Nobody decides on their own organization.
  if (!org || org.isOwn) notFound();
  const m = getMessages(lang);
  const t = m.organizations;
  const f = t.fields;
  const rows: [string, string][] = [
    [f.name, org.name],
    [f.orgType, m.onboarding.orgTypes[org.orgType as keyof typeof m.onboarding.orgTypes] ?? org.orgType],
    [f.city, m.search.cities[org.city as keyof typeof m.search.cities] ?? org.city],
    [f.description, org.description],
    [f.services, org.services],
    [f.programs, org.programs],
    [f.audiences, org.audiences.map((a) => m.badges.options.features[a].name).join(", ")],
    [f.address, org.address],
    [f.phone, org.phone],
    [f.publicEmail, org.publicEmail],
    [f.website, org.website],
  ];
  return (
    <>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="moderation" />
      <main id="main" className={cabinet.page}>
        <p style={{ marginBottom: 20 }}>
          <a href={`/${lang}/moderation/organizations?status=${org.status}`} className={cabinet.linkAll} style={{ marginTop: 0 }}>
            {m.moderation.back}
          </a>
        </p>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{t.moderation.title}</p>
            <h1 className={cabinet.hello}>{org.name}</h1>
            <p className={cabinet.subtitle}>{t.statuses[org.status]}</p>
          </div>
        </header>
        <div className={`${v.two} ${v.section}`}>
          <section className={cabinet.card} aria-labelledby="org-data">
            <h2 id="org-data" className={cabinet.cardTitle}>
              {m.moderation.profileTitle}
            </h2>
            <dl className={v.facts}>
              {rows.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value || t.notFilled}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section className={cabinet.card} aria-labelledby="org-decision">
            <h2 id="org-decision" className={cabinet.cardTitle}>
              {m.moderation.decisionTitle}
            </h2>
            {org.statusReason ? (
              <div className={v.reason}>
                <strong>{t.reasonLabel}</strong>
                {org.statusReason}
              </div>
            ) : null}
            <div className={v.section}>
              <ModerationDecision
                profileId={org.id}
                actions={orgModerationActions(org.status)}
                m={m.moderation}
                endpoint="/api/moderation/organizations"
                labels={t.moderation.actions}
                reasonHint={t.moderation.reasonHint}
              />
            </div>
          </section>
        </div>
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

export const OrgModerationQueuePage = ({ lang, searchParams }: { lang: Locale; searchParams: Promise<Query> }) => (
  <Shell lang={lang}>
    <QueueBody lang={lang} searchParams={searchParams} />
  </Shell>
);
export const OrgModerationCasePage = ({ lang, id }: { lang: Locale; id: Promise<string> }) => (
  <Shell lang={lang}>
    <CaseBody lang={lang} id={id} />
  </Shell>
);
