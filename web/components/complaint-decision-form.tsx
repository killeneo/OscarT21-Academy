"use client";

import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { Messages } from "@/lib/i18n";
import { DECISION_REASON_MAX, needsReason, type ComplaintStatus } from "@/lib/complaints/rules";
import styles from "./complaints.module.css";

type T = Messages["complaints"]["staff"];

/** A moderator's or administrator's decision: the next status and, for a final decision, a reason. */
export function ComplaintDecisionForm({ id, options, t }: { id: string; options: readonly ComplaintStatus[]; t: T }) {
  const uid = useId();
  const router = useRouter();
  const [picked, setTo] = useState<ComplaintStatus>(options[0]);
  // After a refresh the allowed statuses change (e.g. once taken into review): fall back to the first allowed one.
  const to = options.includes(picked) ? picked : options[0];
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch(`/api/moderation/complaints/${id}`, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to, reason }),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: string } } | null;
      if (res.ok && json?.ok) {
        setSaved(true);
        setReason("");
        router.refresh();
      } else setError(json?.error?.code ?? "server_error");
    } catch {
      setError("network");
    }
    setPending(false);
  }

  const errorText = error ? (Object.hasOwn(t.errors, error) ? t.errors[error as keyof T["errors"]] : t.errors.server_error) : null;
  const required = needsReason(to);

  return (
    <form className={styles.form} onSubmit={submit} aria-labelledby={`${uid}-title`}>
      <h2 id={`${uid}-title`}>{t.decisionTitle}</h2>
      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>{t.actionLabel}</legend>
        {options.map((o) => (
          <label key={o} className={styles.choice}>
            <input type="radio" name={`${uid}-to`} value={o} checked={to === o} onChange={() => setTo(o)} />
            {t.actions[o as keyof T["actions"]]}
          </label>
        ))}
      </fieldset>
      <div>
        <label htmlFor={`${uid}-reason`} className={styles.label}>
          {t.reasonLabel}
        </label>
        <p id={`${uid}-hint`} className={styles.hint}>
          {t.reasonHint}
        </p>
        <textarea
          id={`${uid}-reason`}
          className={styles.textarea}
          value={reason}
          maxLength={DECISION_REASON_MAX}
          onChange={(e) => setReason(e.target.value)}
          required={required}
          aria-required={required}
          aria-describedby={`${uid}-hint${errorText ? ` ${uid}-error` : ""}`}
          aria-invalid={error === "reason_required" ? true : undefined}
        />
      </div>
      <div aria-live="assertive">
        {errorText ? (
          <p role="alert" id={`${uid}-error`} className={styles.error}>
            {errorText}
          </p>
        ) : null}
      </div>
      <div aria-live="polite">{saved ? <p className={styles.success}>{t.saved}</p> : null}</div>
      <div className={styles.row}>
        <button type="submit" className={styles.primary} disabled={pending}>
          {t.save}
        </button>
      </div>
    </form>
  );
}
