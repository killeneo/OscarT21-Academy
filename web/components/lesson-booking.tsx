"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { formatTime, summarizeAvailability, type Availability, type Timezone } from "@/lib/cabinet/availability";
import type { Messages } from "@/lib/i18n";
import { MAX_LESSON, MAX_PICKS, MIN_LESSON, SUBJECT_MAX, type Slot } from "@/lib/lessons/schedule";
import { postJson } from "./recovery-forms";
import styles from "./requests.module.css";
import v from "./verification.module.css";

type LM = Messages["lessons"];
type AM = Messages["parent"]["availability"];
export type BookingChildView = { id: string; title: string; availability: Availability; windows: Slot[] };
type Row = { key: number; day: number; start: number; length: number };

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
const LENGTHS = Array.from({ length: (MAX_LESSON - MIN_LESSON) / 30 + 1 }, (_, i) => MIN_LESSON + i * 30);

/** Start times on a day where a lesson of `length` minutes fits into one free window. */
function startsFor(windows: Slot[], day: number, length: number): number[] {
  const out: number[] = [];
  for (const w of windows) if (w.day === day) for (let t = w.start; t + length <= w.end; t += 30) out.push(t);
  return out;
}

/**
 * The parent picks fixed weekly lesson times for one of their children, from the free windows the server computed
 * (the specialist's free time ∩ the child's time, minus booked time). Times are in the specialist's zone, which is
 * said next to every list. The server checks everything again when booking.
 */
export function LessonBooking({
  requestId, m, am, specialistTz, childrenList, settingsHref, scheduleHref, errors,
}: {
  requestId: string; m: LM; am: AM; specialistTz: Timezone; childrenList: BookingChildView[]; settingsHref: string; scheduleHref: string; errors: Record<string, string>;
}) {
  const uid = useId();
  const router = useRouter();
  const nextKey = useRef(1);
  const [childId, setChildId] = useState(childrenList.find((c) => c.windows.length > 0)?.id ?? childrenList[0]?.id ?? "");
  const child = childrenList.find((c) => c.id === childId) ?? null;
  const windows = child?.windows ?? [];
  const firstRow = (): Row[] => {
    const w = windows[0];
    return w ? [{ key: 0, day: w.day, start: w.start, length: Math.min(60, w.end - w.start) }] : [];
  };
  const [rows, setRows] = useState<Row[]>(firstRow);
  const [subject, setSubject] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const tzName = am.timezones[specialistTz];
  // An individual books for themself (ADR 0011): one entry with the id "self", nothing to choose.
  const forSelf = childrenList.length === 1 && childrenList[0].id === "self";
  const days = [...new Set(windows.map((w) => w.day))];

  function pickChild(id: string) {
    setChildId(id);
    setError(null);
    const w = childrenList.find((c) => c.id === id)?.windows[0];
    setRows(w ? [{ key: nextKey.current++, day: w.day, start: w.start, length: Math.min(60, w.end - w.start) }] : []);
  }

  function update(key: number, patch: Partial<Row>) {
    setRows((rs) =>
      rs.map((r) => {
        if (r.key !== key) return r;
        const n = { ...r, ...patch };
        const starts = startsFor(windows, n.day, n.length);
        if (!starts.includes(n.start)) {
          // Keep the choice valid: the first start that fits, or a shorter lesson.
          const fallback = startsFor(windows, n.day, MIN_LESSON);
          n.start = starts[0] ?? fallback[0] ?? n.start;
          if (starts.length === 0) n.length = MIN_LESSON;
        }
        return n;
      }),
    );
  }

  function add() {
    if (rows.length >= MAX_PICKS || windows.length === 0) return;
    const used = new Set(rows.map((r) => r.day));
    const w = windows.find((x) => !used.has(x.day)) ?? windows[0];
    const key = nextKey.current++;
    setRows((rs) => [...rs, { key, day: w.day, start: w.start, length: Math.min(60, w.end - w.start) }]);
    requestAnimationFrame(() => document.getElementById(`${uid}-${key}-d`)?.focus());
  }

  async function submit() {
    setError(null);
    setPending(true);
    const res = await postJson(`/api/requests/${requestId}/lessons`, {
      childId,
      subject,
      slots: rows.map((r) => ({ day: r.day, start: formatTime(r.start), end: formatTime(r.start + r.length) })),
    });
    setPending(false);
    if (res.ok) router.refresh();
    else {
      setError(res.code);
      if (res.code === "slot_taken") router.refresh();
    }
  }

  const errorText = error ? (errors[error] ?? errors.server_error) : null;

  if (childrenList.length === 0) {
    return (
      <p className={v.hint}>
        {m.book.noChildren} <a href={settingsHref}>{m.book.toSettings}</a>
      </p>
    );
  }

  return (
    <form
      className={v.upload}
      aria-labelledby={`${uid}-title`}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h3 id={`${uid}-title`} className={v.docName}>
        {m.book.title}
      </h3>
      <p className={v.hint}>{fill(forSelf ? m.book.introSelf : m.book.intro, { tz: tzName })}</p>
      <div aria-live="polite">
        {errorText ? (
          <p role="alert" className={styles.error}>
            {errorText}
          </p>
        ) : null}
      </div>

      <fieldset style={{ border: 0, padding: 0, margin: "8px 0 0" }} hidden={forSelf}>
        <legend style={{ fontWeight: 700, marginBottom: 6 }}>{m.book.child}</legend>
        {childrenList.map((c) => (
          <label key={c.id} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 4 }}>
            <input type="radio" name={`${uid}-child`} value={c.id} checked={c.id === childId} onChange={() => pickChild(c.id)} />
            {c.title}
          </label>
        ))}
      </fieldset>

      {child && child.availability.slots.length === 0 ? (
        <p className={v.hint}>
          {m.book.childNoTime} <a href={`${scheduleHref}#child-${child.id}`}>{m.book.toSchedule}</a>
        </p>
      ) : child && windows.length === 0 ? (
        <p className={v.hint}>{m.book.noWindows}</p>
      ) : child ? (
        <>
          <p className={v.hint}>
            <strong>{m.book.windows}:</strong>{" "}
            {summarizeAvailability({ timezone: specialistTz, slots: windows }, am.daysShort, tzName)}
          </p>
          <ul style={{ listStyle: "none", padding: 0, margin: "8px 0 0", display: "grid", gap: 8 }}>
            {rows.map((r, i) => {
              const n = i + 1;
              const starts = startsFor(windows, r.day, r.length);
              const maxLen = Math.max(...windows.filter((w) => w.day === r.day).map((w) => w.end - w.start), MIN_LESSON);
              return (
                <li key={r.key} style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: 8 }}>
                  <div className={v.field} style={{ margin: 0 }}>
                    <label htmlFor={`${uid}-${r.key}-d`}>
                      {m.book.day}
                      <span className="sr-only">{` (${fill(m.book.lessonN, { n })})`}</span>
                    </label>
                    <select id={`${uid}-${r.key}-d`} className={v.input} value={r.day} onChange={(e) => update(r.key, { day: Number(e.target.value) })}>
                      {days.map((d) => (
                        <option key={d} value={d}>
                          {am.days[d - 1]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className={v.field} style={{ margin: 0 }}>
                    <label htmlFor={`${uid}-${r.key}-s`}>
                      {m.book.start}
                      <span className="sr-only">{` (${fill(m.book.lessonN, { n })})`}</span>
                    </label>
                    <select id={`${uid}-${r.key}-s`} className={v.input} value={r.start} onChange={(e) => update(r.key, { start: Number(e.target.value) })}>
                      {starts.map((t) => (
                        <option key={t} value={t}>
                          {formatTime(t)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className={v.field} style={{ margin: 0 }}>
                    <label htmlFor={`${uid}-${r.key}-l`}>
                      {m.book.length}
                      <span className="sr-only">{` (${fill(m.book.lessonN, { n })})`}</span>
                    </label>
                    <select id={`${uid}-${r.key}-l`} className={v.input} value={r.length} onChange={(e) => update(r.key, { length: Number(e.target.value) })}>
                      {LENGTHS.filter((l) => l <= maxLen).map((l) => (
                        <option key={l} value={l}>
                          {fill(m.book.minutes, { n: l })}
                        </option>
                      ))}
                    </select>
                  </div>
                  <span className={v.hint} style={{ paddingBottom: 10 }}>
                    {formatTime(r.start)}–{formatTime(r.start + r.length)}
                  </span>
                  {rows.length > 1 ? (
                    <button
                      type="button"
                      className={styles.secondary}
                      aria-label={fill(m.book.removeN, { n })}
                      onClick={() => {
                        setRows((rs) => rs.filter((x) => x.key !== r.key));
                        requestAnimationFrame(() => document.getElementById(`${uid}-add`)?.focus());
                      }}
                    >
                      {m.book.remove}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <div className={styles.buttons} style={{ marginTop: 8 }}>
            <button type="button" id={`${uid}-add`} className={styles.secondary} onClick={add} disabled={rows.length >= MAX_PICKS}>
              {m.book.add}
            </button>
          </div>
          <div className={v.field} style={{ marginTop: 12 }}>
            <label htmlFor={`${uid}-subject`}>{m.book.subject}</label>
            <input id={`${uid}-subject`} className={v.input} value={subject} maxLength={SUBJECT_MAX} onChange={(e) => setSubject(e.target.value)} aria-describedby={`${uid}-subject-hint`} />
            <p id={`${uid}-subject-hint`} className={v.hint}>
              {m.book.subjectHint}
            </p>
          </div>
          <div className={styles.buttons} style={{ marginTop: 12 }}>
            <button type="submit" className={styles.primary} disabled={pending || rows.length === 0}>
              {m.book.submit}
            </button>
          </div>
        </>
      ) : null}
    </form>
  );
}

/** Cancels a lesson series after a confirmation. */
export function CancelSeriesButton({ seriesId, m, errors }: { seriesId: string; m: LM; errors: Record<string, string> }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <div aria-live="polite">
        {error ? (
          <p role="alert" className={styles.error}>
            {errors[error] ?? errors.server_error}
          </p>
        ) : null}
      </div>
      <button
        type="button"
        className={styles.danger}
        disabled={pending}
        onClick={async () => {
          if (!window.confirm(m.cancelConfirm)) return;
          setPending(true);
          const res = await postJson(`/api/lessons/${seriesId}/cancel`, {});
          setPending(false);
          if (res.ok) router.refresh();
          else setError(res.code);
        }}
      >
        {m.cancel}
      </button>
    </div>
  );
}
