"use client";

import { useEffect, useRef } from "react";
import { clearPendingDetails, loadPendingDetails } from "./signup-details";

/**
 * Right after a person's sign-up: saves the features ticked on the sign-up form in this browser, with the consent
 * given there, as their own badges (POST /api/profile/badges, hidden from the profile until they choose otherwise in
 * settings), then removes them from the browser. `enabled` is decided by the server: a person account created within
 * the last day and with no badges yet. Otherwise whatever waits is removed unsaved, so it can never reach another
 * account on a shared device.
 */
export function PendingDetailsSaver({ enabled }: { enabled: boolean }) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const pending = loadPendingDetails();
    if (!enabled || pending.features.length === 0 || !pending.consent) {
      if (pending.features.length > 0) clearPendingDetails();
      return;
    }
    void fetch("/api/profile/badges", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ features: pending.features, communication: [], roles: [], showInProfile: false, consent: true }),
    })
      .catch(() => null)
      .finally(clearPendingDetails);
  }, [enabled]);
  return null;
}
