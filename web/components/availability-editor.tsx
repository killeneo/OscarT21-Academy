"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  DAY_MINUTES, MAX_SLOTS_PER_DAY, SLOT_STEP_MINUTES, TIMEZONES, WEEKDAYS, checkAvailability, formatTime, isTimezone,
  summarizeAvailability, type Availability, type Slot,
} from "@/lib/cabinet/availability";
import type { Messages } from "@/lib/i18n";
import styles from "./requests.module.css";
import a from "./availability.module.css";
import v from "./verification.module.css";

type AM = Messages["parent"]["availability"];

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
const WORKDAYS = [1, 2, 3, 4, 5];
const WEEKEND = [6, 7];
const ALL_DAYS = [...WEEKDAYS];
/** The table shows the usual lesson hours unless the schedule (or the user) needs the whole day. */
const DEFAULT_FROM = 7 * 60;
const DEFAULT_TO = 22 * 60;

/** Ready-made schedules most families start from; applying one replaces the time of its days. */
const PRESETS: { key: string; days: number[]; start: number; end: number; label: "presetWeekdays" | "presetWeekend" | "presetEveryDay" }[] = [
  { key: "after-school", days: WORKDAYS, start: 15 * 60, end: 18 * 60, label: "presetWeekdays" },
  { key: "mornings", days: WORKDAYS, start: 9 * 60, end: 12 * 60, label: "presetWeekdays" },
  { key: "weekend", days: WEEKEND, start: 10 * 60, end: 14 * 60, label: "presetWeekend" },
  { key: "every-day", days: ALL_DAYS, start: 16 * 60, end: 18 * 60, label: "presetEveryDay" },
];

/** A cell is one weekday and one 30-minute step: "3:900" = Wednesday 15:00–15:30. */
const cellKey = (day: number, minute: number) => `${day}:${minute}`;

function cellsOf(slots: Slot[]): Set<string> {
  const cells = new Set<string>();
  for (const s of slots) for (let t = s.start; t < s.end; t += SLOT_STEP_MINUTES) cells.add(cellKey(s.day, t));
  return cells;
}

/** Ticked cells back to intervals: consecutive cells of a day become one "from – to". */
function slotsOf(cells: Set<string>): Slot[] {
  const slots: Slot[] = [];
  for (const day of WEEKDAYS) {
    let start: number | null = null;
    for (let t = 0; t <= DAY_MINUTES; t += SLOT_STEP_MINUTES) {
      const on = t < DAY_MINUTES && cells.has(cellKey(day, t));
      if (on && start === null) start = t;
      if (!on && start !== null) {
        slots.push({ day, start, end: t });
        start = null;
      }
    }
  }
  return slots;
}

/** The schedule as one line ("Mon, Wed 15:00–17:00 (Tashkent)"), or the "not set" text. */
export function AvailabilitySummary({ m, value }: { m: AM; value: Availability }) {
  const text = summarizeAvailability(value, m.daysShort, m.timezones[value.timezone]);
  return (
    <p className={v.hint} style={{ marginTop: 6 }}>
      <strong>{m.title}:</strong> {text || m.none}
    </p>
  );
}

async function send(method: "POST" | "DELETE", url: string, body?: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: string } } | null;
    return res.ok && data?.ok ? null : (data?.error?.code ?? "server_error");
  } catch {
    return "network";
  }
}

/**
 * A weekly schedule (a child's lesson time or a specialist's free time) as a table: weekdays are columns, 30-minute
 * steps are rows, a ticked cell means "can". Click a cell to tick or untick it; with a mouse, drag to paint several.
 * The table is an ARIA grid: one Tab stop, arrow keys / Home / End / PageUp / PageDown move, Space or Enter toggles,
 * and every cell is named "Monday, 15:00–15:30". Quick presets, a live summary and the time zone sit around it.
 * `url` takes POST (replace) and DELETE (clear).
 */
export function AvailabilityEditor({
  m, url, heading, initial, errors, onClose,
}: {
  m: AM; url: string; heading: string; initial: Availability; errors: Record<string, string> & { server_error: string }; onClose: (done: string | null) => void;
}) {
  const uid = useId();
  const router = useRouter();
  const [timezone, setTimezone] = useState(initial.timezone);
  const [cells, setCells] = useState<Set<string>>(() => cellsOf(initial.slots));
  const [wholeDay, setWholeDay] = useState(() => initial.slots.some((s) => s.start < DEFAULT_FROM || s.end > DEFAULT_TO));
  const [active, setActive] = useState(() => {
    const first = [...initial.slots].sort((x, y) => x.start - y.start || x.day - y.day)[0];
    return first ? { day: first.day, minute: first.start } : { day: 1, minute: 16 * 60 };
  });
  const [error, setError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  /**
   * Mouse painting: a drag fills the rectangle from the first cell to the current one. Whether it ticks or unticks is
   * decided by the first cell; `base` is the table before the drag, so shrinking the rectangle restores cells.
   */
  const paint = useRef<{ on: boolean; day: number; minute: number; base: Set<string> } | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);

  useEffect(() => {
    const stop = () => {
      paint.current = null;
    };
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, []);

  const from = wholeDay ? 0 : DEFAULT_FROM;
  const to = wholeDay ? DAY_MINUTES : DEFAULT_TO;
  const times: number[] = [];
  for (let t = from; t < to; t += SLOT_STEP_MINUTES) times.push(t);
  const span = (start: number, end: number) => `${formatTime(start)}–${formatTime(end)}`;
  const dayList = (days: number[]) => days.map((d) => m.daysShort[d - 1]).join(", ");
  const cellId = (day: number, minute: number) => `${uid}-c-${day}-${minute}`;

  function announce(text: string) {
    setAnnouncement("");
    window.setTimeout(() => setAnnouncement(text), 50);
  }

  function setCell(day: number, minute: number, on: boolean) {
    setCells((prev) => {
      const k = cellKey(day, minute);
      if (prev.has(k) === on) return prev;
      const next = new Set(prev);
      if (on) next.add(k);
      else next.delete(k);
      return next;
    });
    setError(null);
  }

  function moveTo(day: number, minute: number) {
    setActive({ day, minute });
    requestAnimationFrame(() => document.getElementById(cellId(day, minute))?.focus());
  }

  function onGridKey(e: KeyboardEvent<HTMLTableElement>) {
    const { day, minute } = active;
    const i = Math.max(0, times.indexOf(minute));
    const page = 4; // two hours
    let next: { day: number; minute: number } | null = null;
    if (e.key === "ArrowRight") next = { day: Math.min(7, day + 1), minute };
    else if (e.key === "ArrowLeft") next = { day: Math.max(1, day - 1), minute };
    else if (e.key === "ArrowDown") next = { day, minute: times[Math.min(times.length - 1, i + 1)] };
    else if (e.key === "ArrowUp") next = { day, minute: times[Math.max(0, i - 1)] };
    else if (e.key === "PageDown") next = { day, minute: times[Math.min(times.length - 1, i + page)] };
    else if (e.key === "PageUp") next = { day, minute: times[Math.max(0, i - page)] };
    else if (e.key === "Home") next = { day: e.ctrlKey ? day : 1, minute: e.ctrlKey ? times[0] : minute };
    else if (e.key === "End") next = { day: e.ctrlKey ? day : 7, minute: e.ctrlKey ? times[times.length - 1] : minute };
    else if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      setCell(day, minute, !cells.has(cellKey(day, minute)));
      return;
    } else return;
    e.preventDefault();
    moveTo(next.day, next.minute);
  }

  function onCellDown(e: PointerEvent<HTMLTableCellElement>, day: number, minute: number) {
    const on = !cells.has(cellKey(day, minute));
    setActive({ day, minute });
    setCell(day, minute, on);
    // Drag-painting only with a mouse: on touch screens a swipe must still scroll the page.
    if (e.pointerType === "mouse") {
      paint.current = { on, day, minute, base: new Set(cells) };
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    }
  }

  function paintTo(day: number, minute: number) {
    const p = paint.current;
    if (!p) return;
    const next = new Set(p.base);
    for (let d = Math.min(p.day, day); d <= Math.max(p.day, day); d++) {
      for (let t = Math.min(p.minute, minute); t <= Math.max(p.minute, minute); t += SLOT_STEP_MINUTES) {
        if (p.on) next.add(cellKey(d, t));
        else next.delete(cellKey(d, t));
      }
    }
    setCells(next);
    setError(null);
  }

  function applyPreset(p: (typeof PRESETS)[number]) {
    setCells((prev) => {
      const next = new Set([...prev].filter((k) => !p.days.includes(Number(k.split(":")[0]))));
      for (const day of p.days) for (let t = p.start; t < p.end; t += SLOT_STEP_MINUTES) next.add(cellKey(day, t));
      return next;
    });
    setError(null);
    announce(fill(m.presetApplied, { days: dayList(p.days), time: span(p.start, p.end) }));
  }

  function clearDay(day: number) {
    setCells((prev) => new Set([...prev].filter((k) => Number(k.split(":")[0]) !== day)));
    announce(fill(m.dayCleared, { day: m.days[day - 1] }));
  }

  const slots = slotsOf(cells);
  const body = { timezone, slots: slots.map((s) => ({ day: s.day, start: formatTime(s.start), end: formatTime(s.end) })) };
  const checked = checkAvailability(body);
  const previewText = checked.ok ? summarizeAvailability(checked.value, m.daysShort, m.timezones[timezone]) : "";

  async function save() {
    setServerError(null);
    if (!checked.ok) {
      const issue = checked.issue;
      const day = "index" in issue ? slots[issue.index]?.day : undefined;
      setError(fill(m.errors[issue.code], { max: MAX_SLOTS_PER_DAY }) + (day ? ` (${m.days[day - 1]})` : ""));
      tableRef.current?.focus();
      return;
    }
    setPending(true);
    const code = await send("POST", url, body);
    setPending(false);
    if (code) return setServerError(code);
    router.refresh();
    onClose(m.saved);
  }

  async function clear() {
    if (!window.confirm(m.clearConfirm)) return;
    setPending(true);
    const code = await send("DELETE", url);
    setPending(false);
    if (code) return setServerError(code);
    router.refresh();
    onClose(m.cleared);
  }

  const serverText = serverError ? (Object.hasOwn(errors, serverError) ? errors[serverError] : errors.server_error) : null;
  const titleId = `${uid}-title`;
  const activeMinute = times.includes(active.minute) ? active.minute : times[0];

  return (
    <form
      className={`${v.upload} ${a.editor}`}
      aria-labelledby={titleId}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h3 id={titleId} className={v.docName}>
        {heading}
      </h3>
      {m.intro ? <p className={v.hint}>{m.intro}</p> : null}
      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>
      <div aria-live="polite">
        {error ? (
          <p role="alert" className={styles.error}>
            {m.errorSummary} {error}
          </p>
        ) : null}
        {serverText ? (
          <p role="alert" className={styles.error}>
            {serverText}
          </p>
        ) : null}
      </div>

      <fieldset className={a.presets}>
        <legend className={a.legend}>{m.presetsTitle}</legend>
        <div className={a.chips}>
          {PRESETS.map((p) => (
            <button key={p.key} type="button" className={a.chip} onClick={() => applyPreset(p)}>
              {m[p.label]} {span(p.start, p.end)}
            </button>
          ))}
        </div>
        <p className={v.hint}>{m.presetsHint}</p>
      </fieldset>

      <p id={`${uid}-help`} className={v.hint}>
        {m.gridHelp}
      </p>
      <div className={a.gridWrap}>
        <table
          ref={tableRef}
          role="grid"
          aria-labelledby={titleId}
          aria-describedby={`${uid}-help`}
          aria-multiselectable="true"
          className={a.grid}
          onKeyDown={onGridKey}
          tabIndex={-1}
        >
          <thead>
            <tr>
              <th scope="col" className={a.corner}>
                <span className="sr-only">{m.timeColumn}</span>
              </th>
              {WEEKDAYS.map((day) => (
                <th key={day} scope="col" className={a.dayHead}>
                  <abbr title={m.days[day - 1]}>{m.daysShort[day - 1]}</abbr>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {times.map((t) => (
              <tr key={t} className={t % 60 === 0 ? a.hourRow : undefined}>
                <th scope="row" className={a.timeHead}>
                  <span className={t % 60 === 0 ? undefined : "sr-only"}>{formatTime(t)}</span>
                </th>
                {WEEKDAYS.map((day) => {
                  const on = cells.has(cellKey(day, t));
                  const isActive = day === active.day && t === activeMinute;
                  return (
                    <td
                      key={day}
                      id={cellId(day, t)}
                      role="gridcell"
                      aria-selected={on}
                      aria-label={`${m.days[day - 1]}, ${span(t, t + SLOT_STEP_MINUTES)}`}
                      tabIndex={isActive ? 0 : -1}
                      className={`${a.cell} ${on ? a.cellOn : ""}`}
                      onPointerDown={(e) => onCellDown(e, day, t)}
                      onPointerEnter={() => paintTo(day, t)}
                      onFocus={() => {
                        if (!isActive) setActive({ day, minute: t });
                      }}
                    />
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className={a.gridTools}>
        <button type="button" className={a.small} aria-pressed={wholeDay} onClick={() => setWholeDay((w) => !w)}>
          {wholeDay ? fill(m.showUsualHours, { from: formatTime(DEFAULT_FROM), to: formatTime(DEFAULT_TO) }) : m.showWholeDay}
        </button>
        <span className={a.clearDays}>
          <span className={v.hint}>{m.clearDayLabel}</span>
          {WEEKDAYS.map((day) => (
            <button
              key={day}
              type="button"
              className={a.small}
              disabled={![...cells].some((k) => Number(k.split(":")[0]) === day)}
              aria-label={fill(m.clearDayFor, { day: m.days[day - 1] })}
              onClick={() => clearDay(day)}
            >
              {m.daysShort[day - 1]}
            </button>
          ))}
        </span>
      </div>

      <div className={a.footer}>
        <p className={a.preview}>
          <strong>{m.preview}:</strong> {previewText || m.none}
        </p>
        <div className={a.tz}>
          <label htmlFor={`${uid}-tz`}>{m.timezone}</label>
          <select
            id={`${uid}-tz`}
            className={a.time}
            value={timezone}
            onChange={(e) => {
              if (isTimezone(e.target.value)) setTimezone(e.target.value);
            }}
          >
            {TIMEZONES.map((z) => (
              <option key={z} value={z}>
                {m.timezones[z]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className={styles.buttons} style={{ marginTop: 16 }}>
        <button type="submit" className={styles.primary} disabled={pending}>
          {m.save}
        </button>
        <button type="button" className={styles.secondary} onClick={() => onClose(null)}>
          {m.cancel}
        </button>
        {initial.slots.length > 0 ? (
          <button type="button" className={styles.danger} disabled={pending} onClick={() => void clear()}>
            {m.clear}
          </button>
        ) : null}
      </div>
    </form>
  );
}
