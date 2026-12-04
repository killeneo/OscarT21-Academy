import type { ReactNode } from "react";
import { isTimezone, summarizeAvailability } from "@/lib/cabinet/availability";
import type { Locale, Messages } from "@/lib/i18n";
import { getSpecialistAvailability } from "@/lib/lessons/availability-service";
import { activeSeriesOfRequest, bookingContext, type SeriesRow } from "@/lib/lessons/service";
import { CancelSeriesButton, LessonBooking } from "./lesson-booking";
import chat from "./chat.module.css";
import styles from "./requests.module.css";
import v from "./verification.module.css";

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

/** "Mon, Thu 16:00–17:00 (Tashkent)" for a series. */
export function seriesTimes(s: Pick<SeriesRow, "slots" | "timezone">, am: Messages["parent"]["availability"]): string {
  const tz = isTimezone(s.timezone) ? s.timezone : "Asia/Tashkent";
  return summarizeAvailability({ timezone: tz, slots: s.slots }, am.daysShort, am.timezones[tz]);
}

/** A child as the specialist may see it: the parent's label (or "Student"), and the age. Never a name or diagnosis. */
export function childTitle(s: Pick<SeriesRow, "child" | "forSelf" | "side">, m: Messages["lessons"], fallback = m.student, year = new Date().getUTCFullYear()): string {
  // An individual's own lessons: a neutral label, nothing about the person.
  if (s.forSelf) return s.side === "specialist" ? m.selfStudent : m.forSelf;
  if (!s.child) return m.childRemoved;
  const name = s.child.label || fallback;
  return `${name}, ${fill(m.age, { n: Math.max(0, year - s.child.birthYear) })}`;
}

/**
 * The "Regular lessons" block of a request page. For an accepted request without lessons, the parent books the time
 * and the specialist sees that the parent is choosing; with an active series both sides see it and can cancel it.
 */
export async function RequestLessons({ lang, m, requestId, status, side, userId, forSelf = false }: { lang: Locale; m: Messages; requestId: string; status: string; side: "parent" | "specialist"; userId: string; forSelf?: boolean }) {
  if (status !== "accepted") return null;
  const l = m.lessons;
  const am = m.parent.availability;
  const errors = { ...m.parent.errors, ...l.errors } as Record<string, string>;
  const series = await activeSeriesOfRequest(userId, requestId);

  let body: ReactNode;
  if (series) {
    body = (
      <>
        <p>
          <strong>{childTitle(series, l, side === "parent" ? m.parent.children.untitled : l.student)}</strong>
        </p>
        <p className={v.hint}>{seriesTimes(series, am)}</p>
        {series.subject ? <p className={v.hint}>{fill(l.subjectLine, { subject: series.subject })}</p> : null}
        <div className={styles.buttons} style={{ marginTop: 12 }}>
          <a className={styles.secondary} href={`/${lang}/lessons/${series.id}`}>
            {side === "specialist" ? l.openStudent : l.openSeries}
          </a>
          <a className={styles.secondary} href={`/${lang}/diary/${series.id}`}>
            {m.diary.open}
          </a>
          <CancelSeriesButton seriesId={series.id} m={l} errors={errors} />
        </div>
      </>
    );
  } else if (side === "parent") {
    const ctx = await bookingContext(userId, requestId, forSelf);
    if (!ctx) return null;
    body =
      ctx.specialist.slots.length === 0 ? (
        <p className={v.hint}>{l.book.specialistNoTime}</p>
      ) : (
        <LessonBooking
          requestId={requestId}
          m={l}
          am={am}
          specialistTz={ctx.specialist.timezone}
          childrenList={ctx.children.map((c) => ({ id: c.id, title: forSelf ? l.forSelf : c.label || m.parent.children.untitled, availability: c.availability, windows: c.windows }))}
          settingsHref={`/${lang}/settings`}
          scheduleHref={`/${lang}/account`}
          errors={errors}
        />
      );
  } else {
    const own = await getSpecialistAvailability(userId);
    body = (
      <p className={v.hint}>
        {own && own.slots.length > 0 ? l.waitingParent : l.setFreeTime} <a href={`/${lang}/account#free-time`}>{l.availability.change}</a>
      </p>
    );
  }

  return (
    <section aria-labelledby="lessons-title" className={chat.chat}>
      <h2 id="lessons-title" className={chat.title}>
        {l.title}
      </h2>
      {body}
    </section>
  );
}
