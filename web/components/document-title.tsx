"use client";

import { useEffect } from "react";

/**
 * Puts a name in front of the page title once the page's own (already authorized) part has rendered, so screen-reader
 * users can tell tabs and history entries apart. The route metadata stays generic on purpose: it is produced before
 * the session check and must not carry names.
 */
export function DocumentTitle({ prefix }: { prefix: string }) {
  useEffect(() => {
    const original = document.title;
    if (!original.startsWith(`${prefix} — `)) document.title = `${prefix} — ${original}`;
    return () => {
      document.title = original;
    };
  }, [prefix]);
  return null;
}
