import type { Messages } from "@/lib/i18n";
import type { PublicSchedule, ScheduleState } from "@/lib/search/specialists";
import styles from "./schedule-grid.module.css";

type Props = { m: Messages["profile"]; days: readonly string[]; timezoneName: string; schedule: PublicSchedule };

const fill = (tpl: string, vars: Record<string, string>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");
const time = (half: number) => `${String(Math.floor(half / 2)).padStart(2, "0")}:${half % 2 ? "30" : "00"}`;
const MARK: Record<ScheduleState, string> = { free: "✓", busy: "×", off: "" };

/**
 * A specialist's week at a glance: rows are half-hours, columns are weekdays. Free, busy and not-working are told
 * apart by colour, a symbol and a text alternative, never by colour alone. Only hours where the specialist has any
 * free or busy time are shown. Server component: a plain table, readable with a screen reader.
 */
export function SpecialistSchedule({ m, days, timezoneName, schedule }: Props) {
  const used = schedule.days.flatMap((d) => d.flatMap((s, i) => (s === "off" ? [] : [i])));
  if (used.length === 0) return <p className={styles.none}>{m.scheduleNone}</p>;
  const from = Math.min(...used);
  const to = Math.max(...used);
  const label: Record<ScheduleState, string> = { free: m.scheduleFree, busy: m.scheduleBusy, off: m.scheduleOff };
  const rows = Array.from({ length: to - from + 1 }, (_, i) => from + i);

  return (
    <div>
      <p className={styles.intro}>{fill(m.scheduleIntro, { tz: timezoneName })}</p>
      <ul className={styles.legend} aria-label={m.scheduleLegend}>
        {(["free", "busy", "off"] as const).map((k) => (
          <li key={k}>
            <span className={`${styles.swatch} ${styles[k]}`} aria-hidden="true">
              {MARK[k]}
            </span>
            {label[k]}
          </li>
        ))}
      </ul>
      <div className={styles.scroll} tabIndex={0} role="group" aria-label={m.scheduleTitle}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">{m.scheduleTime}</span>
              </th>
              {days.map((d) => (
                <th key={d} scope="col">
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((half) => (
              <tr key={half}>
                <th scope="row" className={half % 2 ? styles.halfHour : undefined}>
                  {time(half)}
                </th>
                {schedule.days.map((d, di) => (
                  <td key={di} className={`${styles.cell} ${styles[d[half]]}`}>
                    <span aria-hidden="true">{MARK[d[half]]}</span>
                    <span className="sr-only">{label[d[half]]}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
