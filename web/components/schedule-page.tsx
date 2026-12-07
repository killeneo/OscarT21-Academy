import type { SessionUser } from "@/lib/auth/session";
import { listChildren } from "@/lib/cabinet/service";
import { getMessages, type Locale } from "@/lib/i18n";
import { getSpecialistAvailability } from "@/lib/lessons/availability-service";
import { ArrowIcon } from "./icons";
import { SpecialistAvailability } from "./specialist-availability";
import cabinet from "./cabinet.module.css";
import styles from "./profile.module.css";
import { isClientOrProfessional, isParent, isProfessional } from "@/lib/auth/roles";

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

/**
 * The weekly schedule cards of the Cabinet: for a parent, when each of their children can have lessons; for a
 * specialist, their free time for regular lessons. Only the user's own data, chosen by the session; other roles get
 * nothing. Rendered inside the Cabinet's column (the standalone /schedule page now redirects there).
 */
export async function ScheduleSections({ lang, user }: { lang: Locale; user: SessionUser }) {
  if (!isClientOrProfessional(user)) return null;
  const m = getMessages(lang);
  const t = m.schedule;
  // Child schedules are a parent's, free time a professional's; a person may have both (ADR 0013). Someone who only
  // looks for a specialist for themself has neither card (ADR 0011).
  const parent = isParent(user);
  const professional = isProfessional(user);
  if (!parent && !professional) return null;
  const [children, freeTime] = await Promise.all([parent ? listChildren(user.id) : null, professional ? getSpecialistAvailability(user.id) : null]);
  const currentYear = new Date().getUTCFullYear();
  const am = m.parent.availability;

  return (
    <>
      {freeTime ? (
        <section id="free-time" className={cabinet.card} aria-labelledby="sched-free">
          <h2 id="sched-free" className={cabinet.cardTitle}>
            {m.lessons.availability.title}
          </h2>
          <p className={styles.cardIntro}>{m.lessons.availability.intro}</p>
          <SpecialistAvailability m={{ ...am, ...m.lessons.availability, intro: "" }} initial={freeTime} errors={m.parent.errors} />
        </section>
      ) : null}

      {children && children.length === 0 ? (
        <section className={cabinet.card} aria-labelledby="sched-empty">
          <h2 id="sched-empty" className={cabinet.cardTitle}>
            {am.title}
          </h2>
          <p className={styles.cardIntro}>{t.noChildren}</p>
          <a href={`/${lang}/settings`} className={cabinet.linkAll}>
            {t.addChild} <ArrowIcon className={cabinet.arrow} />
          </a>
        </section>
      ) : null}

      {children?.map((c) => {
        const name = c.label || m.parent.children.untitled;
        return (
          <section key={c.id} id={`child-${c.id}`} className={cabinet.card} aria-labelledby={`sched-${c.id}`}>
            <h2 id={`sched-${c.id}`} className={cabinet.cardTitle}>
              {name}
              <span className={cabinet.muted}> · {fill(m.parent.children.age, { n: Math.max(0, currentYear - c.birthYear) })}</span>
            </h2>
            <p className={styles.cardIntro}>{am.intro}</p>
            <SpecialistAvailability
              m={{ ...am, intro: "" }}
              url={`/api/children/${c.id}/availability`}
              heading={fill(am.openFor, { name })}
              name={name}
              initial={c.availability}
              errors={m.parent.errors}
            />
          </section>
        );
      })}
    </>
  );
}
