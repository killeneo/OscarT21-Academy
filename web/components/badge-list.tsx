import type { Messages } from "@/lib/i18n";
import { BADGE_COMMUNICATION, BADGE_FEATURES, BADGE_ROLES, type Badges } from "@/lib/profile/badges";
import { BadgeIcon } from "./badge-icons";
import styles from "./badges.module.css";

type BM = Messages["badges"];
export type BadgeGroup = "features" | "communication" | "roles";
export const BADGE_GROUPS: Record<BadgeGroup, readonly string[]> = { features: BADGE_FEATURES, communication: BADGE_COMMUNICATION, roles: BADGE_ROLES };

/** Name and hint of one badge in the UI language. */
export function badgeText(m: BM, group: BadgeGroup, slug: string): { name: string; hint: string } {
  const opts = m.options[group] as Record<string, { name: string; hint: string }>;
  return opts[slug] ?? { name: slug, hint: "" };
}

/**
 * Read-only badges, grouped, each as an icon with its visible name (the icon is decorative). Renders nothing when no
 * badge is chosen. Used on the specialist's profile and, for the specialist, on a request.
 */
export function BadgeList({ m, badges, title, headingLevel = 3, forChild = false }: { m: BM; badges: Badges; title: string; headingLevel?: 2 | 3; forChild?: boolean }) {
  const groups = (Object.keys(BADGE_GROUPS) as BadgeGroup[]).filter((g) => badges[g].length > 0);
  const conditions = forChild ? "" : badges.conditions;
  if (groups.length === 0 && !conditions) return null;
  const H = headingLevel === 2 ? "h2" : "h3";
  const Sub = headingLevel === 2 ? "h3" : "h4";
  return (
    <section className={styles.section} aria-label={title}>
      <H className={styles.legend}>{title}</H>
      {groups.map((g) => (
        <div key={g}>
          <Sub className={styles.listTitle}>{forChild && g !== "roles" ? m.childGroups[g].title : m.groups[g].title}</Sub>
          <ul className={styles.grid}>
            {(badges[g] as string[]).map((slug) => {
              const t = badgeText(m, g, slug);
              return (
                <li key={slug} className={styles.tile}>
                  <BadgeIcon slug={slug} className={styles.icon} />
                  <span className={styles.name}>{t.name}</span>
                  {t.hint ? <span className={styles.hint}>{t.hint}</span> : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {conditions ? (
        <div>
          <Sub className={styles.listTitle}>{m.profileConditions}</Sub>
          <p style={{ margin: 0, whiteSpace: "pre-line" }}>{conditions}</p>
        </div>
      ) : null}
    </section>
  );
}
