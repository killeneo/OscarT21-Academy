import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getUserCard } from "@/lib/admin/user-card";
import { complaintsAboutUser, type StaffComplaintRow } from "@/lib/complaints/service";
import { getMessages, localeNames, type Locale, type Messages } from "@/lib/i18n";
import { adminOnly, Frame } from "./admin-pages";
import { isProfessional } from "@/lib/auth/roles";
import { AdminRolesForm, EraseAccountAction } from "./admin-forms";
import { accountLabel } from "./role-labels";
import { ArrowIcon } from "./icons";
import cabinet from "./cabinet.module.css";
import styles from "./complaints.module.css";
import v from "./verification.module.css";

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
const pick = <T extends Record<string, string>>(dict: T, key: string): string => (Object.hasOwn(dict, key) ? dict[key as keyof T] : key);

function ComplaintList({ lang, rows, m, title, empty }: { lang: Locale; rows: StaffComplaintRow[]; m: Messages; title: string; empty: string }) {
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium" });
  return (
    <div>
      <h3 className={styles.label}>{title}</h3>
      {rows.length === 0 ? (
        <p className={cabinet.muted}>{empty}</p>
      ) : (
        <ul className={styles.history}>
          {rows.map((r) => (
            <li key={r.id}>
              <a href={`/${lang}/moderation/complaints/${r.id}`}>
                {date.format(r.createdAt)} — {m.complaints.targets[r.target]}, {m.complaints.reasons[r.reason]}
              </a>{" "}
              ({m.complaints.statuses[r.status]})
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The administrator's card of one user: account data and the role's profile, by data minimisation. No verification
 * documents (they stay in moderation), no children's data except how many child records exist, no request texts.
 * Opening the card is recorded in the audit log.
 */
async function Body({ lang, id }: { lang: Locale; id: Promise<string> }) {
  const userId = await id;
  const here = `/${lang}/admin/users/${userId}`;
  const admin = await adminOnly(lang, here);
  const m = getMessages(lang);
  const t = m.admin;
  const c = t.userCard;
  const card = await getUserCard(admin.id, userId);
  if (!card) notFound();
  const complaints = await complaintsAboutUser(card.id);
  const date = new Intl.DateTimeFormat(localeNames[lang].numbers, { dateStyle: "medium" });
  const nf = new Intl.NumberFormat(localeNames[lang].numbers, { maximumFractionDigits: 0 });
  const s = card.specialist;

  return (
    <Frame lang={lang} user={admin} section="users" m={m}>
      <p className={v.section}>
        <a href={`/${lang}/admin/users`} className={cabinet.linkAll}>
          {c.back} <ArrowIcon className={cabinet.arrow} />
        </a>
      </p>
      <section className={styles.card} aria-labelledby="user-account">
        <h2 id="user-account">{card.displayName || card.email || "—"}</h2>
        <p className={styles.hint}>{c.accessNote}</p>
        <dl className={styles.facts}>
          <dt>{t.users.email}</dt>
          <dd>
            {card.email ?? t.users.noEmail}
            {card.email && !card.emailVerified ? ` (${t.users.emailUnverified})` : ""}
          </dd>
          <dt>{t.users.role}</dt>
          <dd>{accountLabel(m.accountRoles, card)}</dd>
          <dt>{t.users.status}</dt>
          <dd>{t.statuses[card.status]}</dd>
          <dt>{t.users.registered}</dt>
          <dd>{date.format(card.createdAt)}</dd>
          <dt>{c.locale}</dt>
          <dd>{card.locale ?? "ru"}</dd>
        </dl>
        {card.status === "suspended" && card.accountKind !== "admin" && card.id !== admin.id ? (
          <EraseAccountAction m={t} userId={card.id} userName={card.displayName || card.email || ""} listHref={`/${lang}/admin/users`} />
        ) : null}
      </section>

      {card.accountKind === "person" && card.id !== admin.id ? (
        <section className={styles.card} aria-labelledby="user-roles">
          <h2 id="user-roles">{t.userRoles.title}</h2>
          <p className={styles.hint}>{t.userRoles.intro}</p>
          <AdminRolesForm m={t} roleTexts={m.accountRoles} roleErrors={m.rolesSettings.errors} userId={card.id} initial={card.roles} />
        </section>
      ) : null}

      {card.parent ? (
        <section className={styles.card} aria-labelledby="user-parent">
          <h2 id="user-parent">{c.parentTitle}</h2>
          <dl className={styles.facts}>
            <dt>{c.children}</dt>
            <dd>{card.parent.children}</dd>
            <dt>{c.requestsSent}</dt>
            <dd>{card.parent.requestsSent}</dd>
          </dl>
          <p className={styles.hint}>{c.childrenHint}</p>
        </section>
      ) : null}

      {isProfessional(card) ? (
        <section className={styles.card} aria-labelledby="user-specialist">
          <h2 id="user-specialist">{c.specialistTitle}</h2>
          {s ? (
            <>
              <dl className={styles.facts}>
                <dt>{c.publicName}</dt>
                <dd>{s.displayName}</dd>
                <dt>{c.category}</dt>
                <dd>{s.categoryName[lang] || s.categoryName.ru || s.category}</dd>
                <dt>{c.headline}</dt>
                <dd>{s.headline || "—"}</dd>
                <dt>{c.city}</dt>
                <dd>{pick(m.search.cities, s.city)}</dd>
                <dt>{c.formats}</dt>
                <dd>{s.formats.map((f) => pick(m.search.formats, f)).join(", ") || "—"}</dd>
                <dt>{c.price}</dt>
                <dd>{s.priceFrom === s.priceTo ? nf.format(s.priceFrom) : `${nf.format(s.priceFrom)} – ${nf.format(s.priceTo)}`}</dd>
                <dt>{c.experience}</dt>
                <dd>{s.experienceYears}</dd>
                <dt>{c.ages}</dt>
                <dd>
                  {s.ageMin}–{s.ageMax}
                </dd>
                <dt>{c.verification}</dt>
                <dd>{pick(m.onboarding.statuses, s.verificationStatus)}</dd>
                <dt>{c.published}</dt>
                <dd>{s.isPublished ? c.yes : c.no}</dd>
                <dt>{c.services}</dt>
                <dd>{s.services}</dd>
                <dt>{c.requestsReceived}</dt>
                <dd>{s.requestsReceived}</dd>
              </dl>
              <p className={styles.hint}>{c.documentsHint}</p>
              <ul className={styles.links}>
                {s.isPublished ? (
                  <li>
                    <a href={`/${lang}/specialists/${s.profileId}`}>{c.openPublic}</a>
                  </li>
                ) : null}
                <li>
                  <a href={`/${lang}/moderation/${s.profileId}`}>{c.openModeration}</a>
                </li>
              </ul>
            </>
          ) : (
            <p className={cabinet.muted}>{c.noProfile}</p>
          )}
        </section>
      ) : null}

      {card.organization ? (
        <section className={styles.card} aria-labelledby="user-org">
          <h2 id="user-org">{c.organizationTitle}</h2>
          <dl className={styles.facts}>
            <dt>{c.publicName}</dt>
            <dd>{card.organization.name}</dd>
            <dt>{t.users.status}</dt>
            <dd>{pick(m.organizations.statuses, card.organization.status)}</dd>
          </dl>
          <ul className={styles.links}>
            <li>
              <a href={`/${lang}/moderation/organizations/${card.organization.id}`}>{c.openModeration}</a>
            </li>
          </ul>
        </section>
      ) : null}

      <section className={styles.card} aria-labelledby="user-complaints">
        <h2 id="user-complaints">{c.complaintsTitle}</h2>
        <ComplaintList lang={lang} rows={complaints.against} m={m} title={c.complaintsAgainst} empty={c.none} />
        <ComplaintList lang={lang} rows={complaints.filed} m={m} title={c.complaintsFiled} empty={c.none} />
        <p className={styles.hint}>{fill(c.limitNote, { n: 20 })}</p>
      </section>
    </Frame>
  );
}

export function AdminUserCardPage({ lang, id }: { lang: Locale; id: Promise<string> }) {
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
