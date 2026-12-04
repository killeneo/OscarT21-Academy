"use client";

import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import styles from "./chat.module.css";

export type MenuItem = { key: string; label: string; onSelect: () => void; danger?: boolean; disabled?: boolean };

type Props = {
  label: string;
  items: MenuItem[];
  /** Where the menu opens (viewport coordinates): the pointer, or the message's corner when opened from the keyboard. */
  at: { x: number; y: number };
  onClose: (restoreFocus: boolean) => void;
};

/**
 * Context menu of a chat message (WAI-ARIA menu pattern): focus moves to the first item; Up/Down/Home/End move,
 * Enter/Space choose, Escape or Tab close and return focus to the message. A click outside, scrolling or resizing
 * closes it too. Positioned at the pointer and kept inside the viewport.
 */
export function MessageMenu({ label, items, at, onClose }: Props) {
  const ref = useRef<HTMLUListElement>(null);

  // Keep the menu on screen (measured after render, before paint).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(at.x, window.innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(at.y, window.innerHeight - r.height - 8))}px`;
  }, [at.x, at.y]);

  // `onClose` must be stable (useCallback): this effect also moves focus into the menu.
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose(false);
    };
    const onAway = () => onClose(false);
    document.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("scroll", onAway, true);
    window.addEventListener("resize", onAway);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("scroll", onAway, true);
      window.removeEventListener("resize", onAway);
    };
  }, [onClose]);

  function onKeyDown(e: KeyboardEvent<HTMLUListElement>) {
    const all = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [])];
    const i = all.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => all[(n + all.length) % all.length]?.focus();
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(all.length - 1);
    else if (e.key === "Escape" || e.key === "Tab") onClose(true);
    else return;
    e.preventDefault();
  }

  return (
    <ul ref={ref} role="menu" aria-label={label} className={styles.menu} onKeyDown={onKeyDown}>
      {items.map((item) => (
        <li
          key={item.key}
          role="menuitem"
          tabIndex={-1}
          aria-disabled={item.disabled || undefined}
          className={`${styles.menuItem} ${item.danger ? styles.menuDanger : ""}`}
          onClick={() => {
            if (item.disabled) return;
            // Focus goes back to the message first; the action may then move it (to the reply field, the edit box).
            onClose(true);
            item.onSelect();
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            if (item.disabled) return;
            // Focus goes back to the message first; the action may then move it (to the reply field, the edit box).
            onClose(true);
            item.onSelect();
          }}
        >
          {item.label}
        </li>
      ))}
    </ul>
  );
}
