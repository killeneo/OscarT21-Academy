"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { Messages } from "@/lib/i18n";
import { compareHref, getSnapshot, MAX_COMPARE, removeItem } from "@/lib/compare/store";
import { AvatarFace, ShieldIcon } from "./icons";
import styles from "./compare.module.css";
import search from "./search.module.css";

type M = Messages["compare"];
type Tone = "gold" | "teal" | "emerald" | "sand";

export type CompareColumn = { id: string; name: string; category: string; verified: boolean; isDemo: boolean; tone: Tone };
/** One cell per column, in column order. `score` drives best/worst marks; null = no comparable value. */
export type CompareCell = { text: string; score: number | null };
export type CompareRow = { key: string; label: string; better: "high" | "low" | null; bar: boolean; cells: CompareCell[] };
export type CompareGroup = { key: string; title: string; rows: CompareRow[] };

type Props = {
  m: M;
  lang: string;
  verifiedText: string;
  notVerifiedText: string;
  demoText: string;
  columns: CompareColumn[];
  groups: CompareGroup[];
  /** Requested ids the server did not return (hidden or deleted profiles): dropped from the local list too. */
  missing: string[];
};

type Mark = "best" | "worst" | null;

function marks(row: CompareRow, visible: number[]): Mark[] {
  const out: Mark[] = row.cells.map(() => null);
  if (!row.better) return out;
  const scored = visible.filter((i) => row.cells[i].score !== null);
  if (scored.length < 2) return out;
  const values = scored.map((i) => row.cells[i].score as number);
  const hi = Math.max(...values);
  const lo = Math.min(...values);
  if (hi === lo) return out;
  const best = row.better === "high" ? hi : lo;
  const worst = row.better === "high" ? lo : hi;
  for (const i of scored) {
    const v = row.cells[i].score as number;
    out[i] = v === best ? "best" : v === worst ? "worst" : null;
  }
  return out;
}

/** Bar length: how good the value is relative to the best visible one (the best gets a full bar). */
function barWidth(row: CompareRow, i: number, visible: number[]): number | null {
  const v = row.cells[i].score;
  if (!row.bar || !row.better || v === null) return null;
  const values = visible.map((j) => row.cells[j].score).filter((x): x is number => x !== null);
  if (row.better === "high") {
    const hi = Math.max(...values);
    return hi > 0 ? v / hi : 0;
  }
  const lo = Math.min(...values);
  return v > 0 ? lo / v : 1;
}

export function CompareTable({ m, lang, verifiedText, notVerifiedText, demoText, columns, groups, missing }: Props) {
  const [removed, setRemoved] = useState<string[]>([]);
  const [onlyDiff, setOnlyDiff] = useState(false);

  useEffect(() => {
    missing.forEach(removeItem);
  }, [missing]);

  const visible = useMemo(() => columns.map((c, i) => (removed.includes(c.id) ? -1 : i)).filter((i) => i >= 0), [columns, removed]);
  const visibleIds = visible.map((i) => columns[i].id);
  const here = compareHref(lang, visibleIds);

  const remove = (id: string) => {
    removeItem(id);
    const next = [...removed, id];
    setRemoved(next);
    // Keep the address shareable and in step with the table, without a new server round trip.
    window.history.replaceState(null, "", compareHref(
      lang,
      columns.map((c) => c.id).filter((x) => !next.includes(x)),
    ));
  };

  if (visible.length === 0) return <EmptyState m={m} lang={lang} />;

  const rowsShown = groups.map((g) => ({
    ...g,
    rows: g.rows.filter((r) => !onlyDiff || visible.length < 2 || new Set(visible.map((i) => r.cells[i].text)).size > 1),
  }));
  const nothingDiffers = onlyDiff && rowsShown.every((g) => g.rows.length === 0);
  const freeSlots = MAX_COMPARE - visible.length;

  return (
    <>
      <div className={styles.tools}>
        <label className={styles.check}>
          <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} disabled={visible.length < 2} />
          {m.onlyDiff}
        </label>
        <ul className={styles.legend}>
          <li className={styles.best}>
            <span className={styles.value}>
              <span aria-hidden="true" className={styles.mark}>
                ▲
              </span>
              {m.best}
            </span>
          </li>
          <li className={styles.worst}>
            <span className={styles.value}>
              <span aria-hidden="true" className={styles.mark}>
                ▼
              </span>
              {m.worst}
            </span>
          </li>
        </ul>
      </div>

      {visible.length < 2 ? <p className={styles.hint}>{m.oneHint}</p> : null}

      {/* Focusable so keyboard users can scroll the wide table sideways. */}
      <div className={styles.scroller} tabIndex={0} role="region" aria-label={m.tableCaption}>
        <table className={styles.table} style={{ ["--cols" as string]: visible.length + (freeSlots > 0 ? 1 : 0) }}>
          <caption className="sr-only">{m.tableCaption}</caption>
          <thead>
            <tr>
              <th scope="col" className={styles.paramCol}>
                {m.paramCol}
              </th>
              {visible.map((i) => {
                const c = columns[i];
                const profile = `/${lang}/specialists/${c.id}?${new URLSearchParams({ back: here })}`;
                return (
                  <th key={c.id} scope="col" className={styles.colHead}>
                    <div className={styles.colInner}>
                      <button type="button" className={`${styles.iconBtn} ${styles.colRemove}`} aria-label={m.removeAria.replace("{name}", c.name)} onClick={() => remove(c.id)}>
                        <span aria-hidden="true">×</span>
                      </button>
                      <AvatarFace tone={c.tone} className={styles.colAvatar} />
                      <span className={styles.colName}>{c.name}</span>
                      <span className={styles.colCat}>{c.category}</span>
                      <span className={c.verified ? search.badgeOk : search.badgeWait} style={{ alignSelf: "center" }}>
                        {c.verified ? <ShieldIcon /> : null}
                        {c.verified ? verifiedText : notVerifiedText}
                      </span>
                      {c.isDemo ? <span className={search.demo} style={{ alignSelf: "center" }}>{demoText}</span> : null}
                      <a href={profile} className={styles.profileBtn}>
                        {m.openProfile}
                        <span className="sr-only">: {c.name}</span>
                      </a>
                    </div>
                  </th>
                );
              })}
              {freeSlots > 0 ? (
                <td className={styles.addSlot}>
                  <a href={`/${lang}/specialists`} className={styles.addLink}>
                    <span aria-hidden="true" className={styles.addPlus}>
                      +
                    </span>
                    {m.addMore}
                  </a>
                </td>
              ) : null}
            </tr>
          </thead>
          {rowsShown.map((g) =>
            g.rows.length === 0 ? null : (
              <tbody key={g.key}>
                <tr className={styles.groupRow}>
                  <th scope="rowgroup" colSpan={1 + visible.length + (freeSlots > 0 ? 1 : 0)}>
                    {g.title}
                  </th>
                </tr>
                {g.rows.map((r) => {
                  const mk = marks(r, visible);
                  return (
                    <tr key={r.key}>
                      <th scope="row">{r.label}</th>
                      {visible.map((i) => {
                        const cell = r.cells[i];
                        const w = barWidth(r, i, visible);
                        return (
                          <td key={columns[i].id} className={mk[i] === "best" ? styles.best : mk[i] === "worst" ? styles.worst : undefined}>
                            <div className={styles.cell}>
                              <span className={`${styles.value} ${cell.score === null && r.better ? styles.muted : ""}`}>
                                {mk[i] ? (
                                  <span aria-hidden="true" className={styles.mark}>
                                    {mk[i] === "best" ? "▲" : "▼"}
                                  </span>
                                ) : null}
                                {cell.text}
                                {mk[i] ? <span className="sr-only"> ({mk[i] === "best" ? m.best : m.worst})</span> : null}
                              </span>
                              {w !== null ? (
                                <span className={styles.bar} aria-hidden="true">
                                  <span style={{ width: `${Math.max(4, Math.round(w * 100))}%` }} />
                                </span>
                              ) : null}
                            </div>
                          </td>
                        );
                      })}
                      {freeSlots > 0 ? <td aria-hidden="true" /> : null}
                    </tr>
                  );
                })}
              </tbody>
            ),
          )}
        </table>
      </div>
      {nothingDiffers ? (
        <p className={styles.hint} role="status">
          {m.noDiff}
        </p>
      ) : null}
    </>
  );
}

/** Empty comparison. If this browser still has a list (the address lost its ids), the page is reopened with it. */
export function EmptyState({ m, lang }: { m: M; lang: string }) {
  const router = useRouter();
  useEffect(() => {
    const ids = getSnapshot().map((x) => x.id);
    if (ids.length > 0 && !new URLSearchParams(window.location.search).get("ids")) router.replace(compareHref(lang, ids));
  }, [lang, router]);
  return (
    <div className={styles.empty}>
      <h2>{m.emptyTitle}</h2>
      <p>{m.emptyText.replace("{n}", String(MAX_COMPARE))}</p>
      <a href={`/${lang}/specialists`} className={styles.profileBtn}>
        {m.addMore}
      </a>
    </div>
  );
}
