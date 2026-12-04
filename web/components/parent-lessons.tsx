import type { SessionUser } from "@/lib/auth/session";
import { listChildren } from "@/lib/cabinet/service";
import type { Locale, Messages } from "@/lib/i18n";
import { listActiveSeries } from "@/lib/lessons/service";
import { listCategories } from "@/lib/search/specialists";
import { LessonsCalendar } from "./lessons-calendar";
import styles from "./lessons.module.css";

/**
 * The parent's lessons above the catalog on the start page: the next lesson and the week. Nothing is shown while the
 * family has no regular lessons, so the catalog stays the first thing to use.
 */
export async function ParentLessons({ lang, m, user }: { lang: Locale; m: Messages; user: SessionUser }) {
  const series = (await listActiveSeries(user.id)).filter((s) => s.side === "parent");
  if (series.length === 0) return null;
  const [children, categories] = await Promise.all([listChildren(user.id), listCategories({ includeHidden: true })]);
  const viewTz = children.find((c) => c.availability.slots.length > 0)?.availability.timezone ?? series[0].timezone;
  const categoryName = (slug: string) => {
    const c = categories.find((x) => x.slug === slug);
    return c ? (c.name[lang] ?? c.name.ru) : slug;
  };
  return (
    <section className={styles.section} aria-labelledby="family-lessons">
      <h2 id="family-lessons" className={styles.sectionTitle}>
        {m.lessons.parentTitle}
      </h2>
      <p className={styles.muted}>
        {m.lessons.parentSubtitle} <a href={`/${lang}/diary`}>{m.diary.nav}</a>
      </p>
      <LessonsCalendar lang={lang} m={m} series={series} viewTz={viewTz} side="parent" categoryName={categoryName} onlyBusyDays />
    </section>
  );
}
