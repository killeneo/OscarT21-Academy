"use client";

import { useEffect } from "react";

/**
 * Streamed pages arrive after the browser has already tried to jump to `#section`; this repeats the jump once the
 * content is there (e.g. after applying the dashboard's organization filters).
 */
export function ScrollToHash() {
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);
  return null;
}
