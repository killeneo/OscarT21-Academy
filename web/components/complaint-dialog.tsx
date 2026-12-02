"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { Messages } from "@/lib/i18n";
import { COMPLAINT_BODY_MAX, COMPLAINT_REASONS, type ComplaintReason, type ComplaintTarget } from "@/lib/complaints/rules";
import styles from "./complaints.module.css";

type T = Messages["complaints"];
type Target = { target: ComplaintTarget; targetId: string; messageId?: string | null; quote?: string };

type DialogProps = Target & { t: T; open: boolean; onClose: () => void };

/**
 * A complaint form in a modal dialog (native <dialog>: focus stays inside, Escape closes, focus returns to the control
 * that opened it). The server decides whether the user may complain about the target.
 */
export function ComplaintDialog({ t, open, onClose, target, targetId, messageId = null, quote }: DialogProps) {
  const uid = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [reason, setReason] = useState<ComplaintReason | "">("");
  const [body, setBody] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const doneRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setReason("");
      setBody("");
      setError(null);
      setSent(false);
      d.showModal();
    } else if (!open && d.open) d.close();
  }, [open]);

  function handleClose() {
    onClose();
    opener.current?.focus();
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!reason) {
      setError("reason_missing");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/complaints", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target, targetId, messageId: target === "request_message" ? messageId : undefined, reason, body }),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: string } } | null;
      if (res.ok && json?.ok) {
        setSent(true);
        window.requestAnimationFrame(() => doneRef.current?.focus());
      } else setError(json?.error?.code ?? "server_error");
    } catch {
      setError("network");
    }
    setPending(false);
  }

  const errorText = error ? (Object.hasOwn(t.errors, error) ? t.errors[error as keyof T["errors"]] : t.errors.server_error) : null;
  const left = COMPLAINT_BODY_MAX - [...body].length;

  return (
    <dialog ref={ref} className={styles.dialog} aria-labelledby={`${uid}-title`} onClose={handleClose}>
      <h2 id={`${uid}-title`} className={styles.title}>
        {t.dialogTitle[target]}
      </h2>
      {sent ? (
        <div className={styles.form}>
          <p className={styles.success} role="status">
            {t.sent}
          </p>
          <div className={styles.row}>
            <button ref={doneRef} type="button" className={styles.primary} onClick={() => ref.current?.close()}>
              {t.close}
            </button>
          </div>
        </div>
      ) : (
        <form className={styles.form} onSubmit={submit} noValidate>
          <p className={styles.hint}>{t.intro}</p>
          {quote ? <blockquote className={styles.quote}>{quote}</blockquote> : null}
          <fieldset className={styles.fieldset} aria-describedby={error === "reason_missing" ? `${uid}-error` : undefined}>
            <legend className={styles.legend}>{t.reasonLabel}</legend>
            {COMPLAINT_REASONS.filter((r) => target === "specialist_profile" || r !== "fake_profile").map((r) => (
              <label key={r} className={styles.choice}>
                <input type="radio" name={`${uid}-reason`} value={r} checked={reason === r} onChange={() => setReason(r)} required />
                {t.reasons[r]}
              </label>
            ))}
          </fieldset>
          <div>
            <label htmlFor={`${uid}-body`} className={styles.label}>
              {t.bodyLabel}
            </label>
            <p id={`${uid}-hint`} className={styles.hint}>
              {t.bodyHint}
            </p>
            <textarea
              id={`${uid}-body`}
              className={styles.textarea}
              value={body}
              maxLength={COMPLAINT_BODY_MAX}
              onChange={(e) => setBody(e.target.value)}
              aria-describedby={`${uid}-hint ${uid}-count${errorText ? ` ${uid}-error` : ""}`}
              aria-invalid={error === "invalid_input" ? true : undefined}
            />
            <p id={`${uid}-count`} className={styles.hint} aria-live={left <= 100 ? "polite" : "off"}>
              {left <= 200 ? t.counter.replace("{n}", String(left)) : ""}
            </p>
          </div>
          <div aria-live="assertive">
            {errorText ? (
              <p role="alert" id={`${uid}-error`} className={styles.error}>
                {errorText}
              </p>
            ) : null}
          </div>
          <div className={styles.row}>
            <button type="submit" className={styles.primary} disabled={pending}>
              {pending ? t.sending : t.submit}
            </button>
            <button type="button" className={styles.secondary} onClick={() => ref.current?.close()}>
              {t.cancel}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

/** A "Report" link-style button that opens the complaint dialog. */
export function ComplaintButton({ t, label, ...target }: Target & { t: T; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={styles.trigger} onClick={() => setOpen(true)} aria-haspopup="dialog">
        {label}
      </button>
      <ComplaintDialog t={t} open={open} onClose={() => setOpen(false)} {...target} />
    </>
  );
}
