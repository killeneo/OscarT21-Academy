"use client";

import { useId, useState } from "react";
import type { Availability } from "@/lib/cabinet/availability";
import type { Messages } from "@/lib/i18n";
import { AvailabilityEditor, AvailabilitySummary } from "./availability-editor";
import styles from "./requests.module.css";
import v from "./verification.module.css";

type AM = Messages["parent"]["availability"];

/**
 * A weekly schedule on the schedule page: a one-line summary, an open button and the shared editor. By default the
 * specialist's own free time; for a child pass its `url`, `heading` and `name` (the button's accessible name).
 * `m` is the shared editor text, with the specialist's own wording laid over it for free time.
 */
export function SpecialistAvailability({
  m, initial, errors, url = "/api/profile/availability", heading, name,
}: {
  m: AM; initial: Availability; errors: Record<string, string> & { server_error: string }; url?: string; heading?: string; name?: string;
}) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  if (open) {
    return (
      <AvailabilityEditor
        m={m}
        url={url}
        heading={heading ?? m.openFor}
        initial={initial}
        errors={errors}
        onClose={(text) => {
          setOpen(false);
          setDone(text);
          requestAnimationFrame(() => document.getElementById(`${uid}-open`)?.focus());
        }}
      />
    );
  }
  return (
    <div>
      <AvailabilitySummary m={m} value={initial} />
      <div aria-live="polite">{done ? <p className={v.hint}>{done}</p> : null}</div>
      <div className={styles.buttons} style={{ marginTop: 12 }}>
        <button
          type="button"
          id={`${uid}-open`}
          className={styles.secondary}
          onClick={() => {
            setDone(null);
            setOpen(true);
          }}
          aria-label={name ? `${initial.slots.length > 0 ? m.change : m.open}: ${name}` : undefined}
        >
          {initial.slots.length > 0 ? m.change : m.open}
        </button>
      </div>
    </div>
  );
}
