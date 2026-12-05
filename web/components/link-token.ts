"use client";

import { useEffect, useSyncExternalStore } from "react";

/**
 * Single-use tokens from mailed links (sign-up, e-mail confirmation, password reset).
 *
 * New links carry the token in the fragment (`#token=…`), which browsers never send to the server, so it stays out
 * of server and proxy access logs (audit R-04). Links mailed before that change use `?token=…` and keep working
 * until they expire. Once read, the token is moved to sessionStorage (this tab only) and removed from the address
 * bar, so it does not stay in history or screenshots and survives a sign-in in between (e-mail confirmation).
 */
export type LinkTokenKind = "signup" | "verify" | "reset";

const key = (kind: LinkTokenKind) => `linkToken:${kind}`;
const MAX_LENGTH = 200;

function fromAddress(): string | null {
  const hash = new URLSearchParams(window.location.hash.slice(1)).get("token");
  const query = new URLSearchParams(window.location.search).get("token");
  return hash || query || null;
}

function read(kind: LinkTokenKind): string | null {
  const fresh = fromAddress();
  try {
    if (fresh) sessionStorage.setItem(key(kind), fresh);
    const token = fresh ?? sessionStorage.getItem(key(kind));
    return token && token.length <= MAX_LENGTH ? token : null;
  } catch {
    // Storage blocked: the token from the address still works for this page view.
    return fresh && fresh.length <= MAX_LENGTH ? fresh : null;
  }
}

function stripAddress() {
  const url = new URL(window.location.href);
  const hash = new URLSearchParams(url.hash.slice(1));
  if (!url.searchParams.has("token") && !hash.has("token")) return;
  url.searchParams.delete("token");
  hash.delete("token");
  const rest = hash.toString();
  window.history.replaceState(window.history.state, "", url.pathname + url.search + (rest ? `#${rest}` : ""));
}

const noSubscribe = () => () => {};

/** `undefined` while rendering on the server, then the token or `null` (no usable link). */
export function useLinkToken(kind: LinkTokenKind): string | null | undefined {
  const token = useSyncExternalStore(noSubscribe, () => read(kind), () => undefined);
  useEffect(() => {
    stripAddress();
  }, []);
  return token;
}

/** The link is used up (or turned out invalid): forget it in this tab. */
export function forgetLinkToken(kind: LinkTokenKind) {
  try {
    sessionStorage.removeItem(key(kind));
  } catch {
    // Nothing stored.
  }
}
