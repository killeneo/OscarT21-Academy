import { formatTime } from "@/lib/cabinet/availability";
import { localeNames, type Locale, type Messages } from "@/lib/i18n";
import { fromUtc, toUtc, upcoming, weekStart, type Slot } from "@/lib/lessons/schedule";
import type { SeriesRow } from "@/lib/lessons/service";
import { childTitle } from "./request-lessons";
import styles from "./lessons.module.css";

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

type Props = {
  lang: Locale;
  m: Messages;
  series: SeriesRow[];
  /** The zone the viewer reads times in; every series is shown converted to it. */
  viewTz: string;
  side: "parent" | "specialist";
  categoryName: (slug: string) => string;
  /** Show only the days that have lessons (the parent's compact view above the catalog). */
  onlyBusyDays?: boolean;
  now?: Date;
};

/** A series with its slots moved to the viewer's zone. */
function inZone(s: SeriesRow, tz: string): SeriesRow {
  return s.timezone === tz ? s : { ...s, slots: fromUtc(toUtc(s.slots, s.timezone), tz), timezone: tz };
}

/**
 * The week of regular lessons, Monday to Sunday, one column per day (a list per day on phones). Each lesson shows the
 * time, who it is with and what about, and links to the student card / lesson page and to the request chat. Then the
 * next lesson. Plain lists and headings, so it reads in order with a screen reader.
 */
export function LessonsCalendar({ lang, m, series, viewTz, side, categoryName, onlyBusyDays = false, now = new Date() }: Props) {
  const l = m.lessons;
  const am = m.parent.availability;
  const local = series.map((s) => inZone(s, viewTz));
  const monday = weekStart(now, viewTz);
  const fmtDay = new Intl.DateTimeFormat(localeNames[lang].numbers, { day: "numeric", month: "long", timeZone: "UTC" });
  const fmtFull = new Intl.DateTimeFormat(localeNames[lang].numbers, { weekday: "long", day: "numeric", month: "long", timeZone: viewTz });
  const fmtTime = new Intl.DateTimeFormat(localeNames[lang].numbers, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: viewTz });
  const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: viewTz }).format(now);

  const who = (s: SeriesRow) => (side === "specialist" ? childTitle(s, l) : `${s.forSelf ? l.forSelf : s.child ? s.child.label || m.parent.children.untitled : l.childRemoved} · ${s.specialistName}`);
  const next = upcoming(local, now, 1)[0] ?? null;

  return (
    <>
      <ol className={onlyBusyDays ? styles.weekCompact : styles.week} aria-label={l.weekLabel}>
        {[1, 2, 3, 4, 5, 6, 7].map((day) => {
          const date = new Date(monday.getTime() + (day - 1) * 86400000);
          const isToday = date.toISOString().slice(0, 10) === todayKey;
          const items = local
            .flatMap((s) => s.slots.filter((x: Slot) => x.day === day).map((slot) => ({ s, slot })))
            .sort((a, b) => a.slot.start - b.slot.start);
          if (onlyBusyDays && items.length === 0) return null;
          return (
            <li key={day} className={`${styles.day} ${isToday ? styles.today : ""}`} aria-current={isToday ? "date" : undefined}>
              <h3 className={styles.dayTitle}>
                {am.days[day - 1]}
                <span className={styles.dayDate}>
                  {fmtDay.format(date)}
                  {isToday ? ` · ${l.today}` : ""}
                </span>
              </h3>
              {items.length === 0 ? (
                <p className={styles.muted}>{l.noLessonsDay}</p>
              ) : (
                <ul className={styles.lessons}>
                  {items.map(({ s, slot }) => (
                    <li key={`${s.id}-${slot.day}-${slot.start}`} className={styles.lesson}>
                      <p className={styles.time}>
                        {formatTime(slot.start)}–{formatTime(slot.end)}
                      </p>
                      <p>{who(s)}</p>
                      <p>{categoryName(s.helpDirection)}</p>
                      {s.subject ? <p>{fill(l.subjectLine, { subject: s.subject })}</p> : null}
                      <p className={styles.links}>
                        <a href={`/${lang}/lessons/${s.id}`} aria-label={`${side === "specialist" ? l.studentLink : l.lessonLink}: ${who(s)}, ${am.days[day - 1]} ${formatTime(slot.start)}`}>
                          {side === "specialist" ? l.studentLink : l.lessonLink}
                        </a>
                        <a href={`/${lang}/requests/${s.requestId}#chat`} aria-label={`${l.chatLink}: ${who(s)}`}>
                          {l.chatLink}
                        </a>
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
      <p className={styles.muted} style={{ marginTop: 8 }}>
        {fill(l.timesIn, { tz: (am.timezones as Record<string, string>)[viewTz] ?? viewTz })}
      </p>

      <section className={styles.next} aria-labelledby="next-lesson">
        <h3 id="next-lesson" className={styles.sectionTitle}>
          {l.nextTitle}
        </h3>
        {next ? (
          <>
            <p className={styles.nextWhen}>
              {fmtFull.format(next.startsAt)}, {fmtTime.format(next.startsAt)}–{fmtTime.format(next.endsAt)}
            </p>
            <p>{who(next.series)}</p>
            <p className={styles.muted}>{categoryName(next.series.helpDirection)}</p>
            <p className={styles.links}>
              <a href={`/${lang}/lessons/${next.series.id}`}>{side === "specialist" ? l.studentLink : l.lessonLink}</a>
              <a href={`/${lang}/requests/${next.series.requestId}#chat`}>{l.chatLink}</a>
            </p>
          </>
        ) : (
          <p className={styles.muted}>{l.noNext}</p>
        )}
      </section>
    </>
  );
}
