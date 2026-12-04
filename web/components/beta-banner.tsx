"use client";

import styles from "./beta-banner.module.css";

/** Bump the version when the notice text changes, so visitors who closed the old one see the new one. */
export const BETA_BANNER_KEY = "betaBannerClosed:v1";

type Props = {
  m: { badge: string; text: string; note: string; close: string; label: string };
};

/**
 * Dismissible "site is in beta" notice above every page. Closing is remembered in localStorage only (no personal data);
 * the pre-paint script in the root layout sets html[data-beta-banner="closed"] so a closed banner never flashes.
 */
export function BetaBanner({ m }: Props) {
  function close() {
    document.documentElement.setAttribute("data-beta-banner", "closed");
    try {
      localStorage.setItem(BETA_BANNER_KEY, "1");
    } catch {
      // Without storage the banner simply shows again on the next page load.
    }
    // The focused close button disappears: hand focus to the skip link, the next logical stop.
    const next = document.querySelector<HTMLElement>(".skip-link") ?? document.body;
    next.focus({ preventScroll: true });
  }

  return (
    <section className={styles.banner} aria-label={m.label}>
      <div className={styles.inner}>
        <span className={styles.badge} aria-hidden="true">
          <svg viewBox="0 0 24 24" width="14" height="14" focusable="false">
            <path
              fill="currentColor"
              d="M12 2l1.9 5.6L19.5 9l-5.6 1.9L12 16.5l-1.9-5.6L4.5 9l5.6-1.4L12 2zm7 11l.95 2.55L22.5 16.5l-2.55.95L19 20l-.95-2.55-2.55-.95 2.55-.95L19 13z"
            />
          </svg>
          {m.badge}
        </span>
        <p className={styles.text}>
          <strong>{m.text}</strong> <span className={styles.note}>{m.note}</span>
        </p>
      </div>
      <button type="button" className={styles.close} onClick={close} aria-label={m.close} title={m.close}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
          <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      </button>
    </section>
  );
}
