"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Messages } from "@/lib/i18n";
import {
  addItem,
  clearItems,
  compareHref,
  getServerSnapshot,
  getSnapshot,
  MAX_COMPARE,
  removeItem,
  subscribe,
  type CompareItem,
} from "@/lib/compare/store";
import styles from "./compare.module.css";

type M = Messages["compare"];

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

/** The comparison list of this browser; empty during server rendering and the first client render. */
export function useCompareItems(): CompareItem[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

// The card button and the drawer are separate components; a refused add (list full) is reported through the drawer.
const FULL_EVENT = "compare:full";

/** "Compare" toggle on a catalog card. Sits above the card's stretched profile link. */
export function CompareToggle({ m, item }: { m: M; item: CompareItem }) {
  const items = useCompareItems();
  const on = items.some((x) => x.id === item.id);
  return (
    <button
      // The catalog cards are inside the filters' GET form: never a submit button.
      type="button"
      className={on ? styles.toggleOn : styles.toggle}
      aria-pressed={on}
      aria-label={fill(on ? m.removeAria : m.addAria, { name: item.name })}
      onClick={() => {
        if (on) removeItem(item.id);
        else if (!addItem(item)) window.dispatchEvent(new Event(FULL_EVENT));
      }}
    >
      <span aria-hidden="true" className={styles.toggleMark}>
        {on ? "✓" : "+"}
      </span>
      {on ? m.added : m.add}
    </button>
  );
}

/**
 * Non-modal drawer on the right edge: appears (slides in) as soon as the list has someone, opens again on every
 * addition, can be collapsed to a tab. It never takes focus by itself; changes are announced in a polite live region.
 */
export function CompareTray({ m, lang }: { m: M; lang: string }) {
  const items = useCompareItems();
  const [open, setOpen] = useState(true);
  const [notice, setNotice] = useState("");
  const [full, setFull] = useState(false);
  const prev = useRef<CompareItem[] | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const tabRef = useRef<HTMLButtonElement>(null);

  // Announce additions / removals by diffing with the previous list (also covers changes made in other tabs).
  useEffect(() => {
    const before = prev.current;
    prev.current = items;
    if (before === null) return; // first snapshot after hydration: nothing changed by the user
    const added = items.find((x) => !before.some((b) => b.id === x.id));
    const removed = before.find((b) => !items.some((x) => x.id === b.id));
    if (added) {
      setOpen(true);
      setNotice(fill(m.addedNotice, { name: added.name }));
    } else if (removed) {
      setNotice(fill(m.removedNotice, { name: removed.name }));
    }
    if (items.length < MAX_COMPARE) setFull(false);
  }, [items, m]);

  useEffect(() => {
    const onFull = () => {
      setOpen(true);
      setFull(true);
      setNotice(fill(m.full, { n: MAX_COMPARE }));
    };
    window.addEventListener(FULL_EVENT, onFull);
    return () => window.removeEventListener(FULL_EVENT, onFull);
  }, [m]);

  const collapse = () => {
    setOpen(false);
    // Focus was inside the panel that is going away: hand it to the tab that reopens it.
    if (panelRef.current?.contains(document.activeElement)) requestAnimationFrame(() => tabRef.current?.focus());
  };

  const shown = items.length > 0;
  const canCompare = items.length >= 2;


  return (
    <>
      <p className="sr-only" aria-live="polite">
        {notice}
      </p>
      {shown && !open ? (
        <button ref={tabRef} type="button" className={styles.tab} aria-expanded="false" aria-controls="compare-tray" onClick={() => setOpen(true)}>
          <span aria-hidden="true" className={styles.tabMark}>
            ⇄
          </span>
          {fill(m.expand, { n: items.length })}
        </button>
      ) : null}
      <aside
        id="compare-tray"
        aria-labelledby="compare-tray-title"
        className={`${styles.tray} ${shown && open ? styles.trayOpen : ""}`}
        // Off-screen (CSS) and inert while closed: not focusable, not read. Not `hidden`, so it can slide in.
        inert={!(shown && open) || undefined}
        onKeyDown={(e) => {
          if (e.key === "Escape") collapse();
        }}
      >
        <div ref={panelRef} className={styles.trayInner}>
          <div className={styles.trayHead}>
            <h2 id="compare-tray-title" className={styles.trayTitle}>
              {m.trayTitle} <span className={styles.trayCount}>{fill(m.trayCount, { n: items.length, max: MAX_COMPARE })}</span>
            </h2>
            <button type="button" className={styles.iconBtn} aria-label={m.collapse} aria-expanded="true" aria-controls="compare-tray" onClick={collapse}>
              <span aria-hidden="true">›</span>
            </button>
          </div>

          <ol className={styles.slots}>
            {items.map((x) => (
              <li key={x.id} className={styles.slot}>
                <div className={styles.slotText}>
                  <span className={styles.slotName}>{x.name}</span>
                  <span className={styles.slotCat}>{x.category}</span>
                </div>
                <button type="button" className={styles.iconBtn} aria-label={fill(m.removeAria, { name: x.name })} onClick={() => removeItem(x.id)}>
                  <span aria-hidden="true">×</span>
                </button>
              </li>
            ))}
            {Array.from({ length: MAX_COMPARE - items.length }, (_, i) => (
              <li key={`empty-${i}`} className={styles.slotEmpty} aria-hidden="true" />
            ))}
          </ol>

          {full ? (
            <p className={styles.trayWarn} role="alert">
              {fill(m.full, { n: MAX_COMPARE })}
            </p>
          ) : !canCompare ? (
            <p className={styles.trayHint}>{m.trayHint}</p>
          ) : null}

          <div className={styles.trayActions}>
            {canCompare ? (
              <a
                className={styles.go}
                href={compareHref(
                  lang,
                  items.map((x) => x.id),
                )}
              >
                {m.goCompare}
              </a>
            ) : (
              // A link without href is not focusable; the reason is in the hint above.
              <span className={`${styles.go} ${styles.goDisabled}`} aria-disabled="true">
                {m.goCompare}
              </span>
            )}
            <button type="button" className={styles.clear} onClick={() => clearItems()}>
              {m.clear}
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
