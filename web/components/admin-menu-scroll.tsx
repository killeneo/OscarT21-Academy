"use client";

import { useEffect } from "react";

/** On phones the administration menu is a sideways strip: bring the current page's link into view. */
export function AdminMenuScroll() {
  useEffect(() => {
    const current = document.querySelector<HTMLElement>("[data-admin-menu] [aria-current='page']");
    const strip = current?.closest<HTMLElement>("[data-admin-menu-strip]");
    if (!current || !strip || strip.scrollWidth <= strip.clientWidth) return;
    // Horizontal only: the page itself does not move.
    const c = current.getBoundingClientRect();
    const b = strip.getBoundingClientRect();
    strip.scrollLeft += c.left - b.left - (b.width - c.width) / 2;
  }, []);
  return null;
}
