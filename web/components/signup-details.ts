// Optional details chosen on the sign-up form: one's own features (health-related, kept only with a separate consent)
// or, for an organization, who it works with. They cannot travel in the e-mail link, the OAuth cookie or the Telegram
// URL, and the server keeps nothing for an address before the account exists, so they wait in this browser's
// localStorage from the moment the form is sent until the first page after sign-in saves them (at most a day), and
// are removed right after. Features are stored only together with the consent given for them.
import { useMemo, useSyncExternalStore } from "react";
import { ORG_AUDIENCES, parseAudiences, type OrgAudience } from "@/lib/profile/audiences";
import type { SignupChoice } from "@/lib/auth/roles";

export type SignupDetails = { features: OrgAudience[]; consent: boolean; audiences: OrgAudience[] };
export const EMPTY_DETAILS: SignupDetails = { features: [], consent: false, audiences: [] };

/** The badge "features" and the organization audiences are the same eight groups (checked in tests). */
export const DETAIL_GROUPS = ORG_AUDIENCES;

const KEY = "ayra.signup-details";
const TTL_MS = 24 * 60 * 60 * 1000;

/** One's own features are offered to a person signing up for themselves or as a specialist. */
export const featuresOffered = (choice: SignupChoice) =>
  choice.kind === "person" && (choice.roles.includes("client") || choice.roles.includes("specialist"));

/** Features ticked without the consent: the form must not be sent (the consent box is the error target). */
export const featuresNeedConsent = (choice: SignupChoice, d: SignupDetails) =>
  featuresOffered(choice) && d.features.length > 0 && !d.consent;

/** Keeps what this choice uses, or removes the entry when there is nothing to keep. */
export function savePendingDetails(choice: SignupChoice, d: SignupDetails) {
  try {
    const features = featuresOffered(choice) && d.consent ? d.features : [];
    const audiences = choice.kind === "organization" ? d.audiences : [];
    if (features.length + audiences.length === 0) {
      localStorage.removeItem(KEY);
      return;
    }
    localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), features, audiences }));
  } catch {
    // Storage unavailable (private mode, quota): the details can still be set in settings.
  }
}

/** What is waiting, or empty details; an expired or malformed entry is removed. */
export function loadPendingDetails(): SignupDetails {
  try {
    return parsePending(localStorage.getItem(KEY));
  } catch {
    return EMPTY_DETAILS;
  }
}

function parsePending(raw: string | null): SignupDetails {
  try {
    if (!raw) return EMPTY_DETAILS;
    const v = JSON.parse(raw) as { at?: unknown; features?: unknown; audiences?: unknown };
    const features = parseAudiences(v.features);
    const audiences = parseAudiences(v.audiences);
    if (typeof v.at !== "number" || Date.now() - v.at > TTL_MS || v.at > Date.now() || !features || !audiences) {
      localStorage.removeItem(KEY);
      return EMPTY_DETAILS;
    }
    return { features, consent: features.length > 0, audiences };
  } catch {
    return EMPTY_DETAILS;
  }
}

export function clearPendingDetails() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing to clear
  }
}

const readRaw = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};
const noSubscription = () => () => {};

/** What is waiting, read during render (nothing on the server, so the first paint matches). */
export function usePendingDetails(): SignupDetails {
  const raw = useSyncExternalStore(noSubscription, readRaw, () => null);
  return useMemo(() => parsePending(raw), [raw]);
}
