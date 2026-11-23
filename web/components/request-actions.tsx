"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import type { Messages } from "@/lib/i18n";
import type { RequestAction } from "@/lib/requests/state";
import { postJson } from "./recovery-forms";
import styles from "./requests.module.css";

type Props = { requestId: string; actions: RequestAction[]; m: Messages["requests"] };

/** Status buttons of one request. The server decides what is allowed; this only offers what it would accept. */
export function RequestActions({ requestId, actions, m }: Props) {
  const router = useRouter();
  const uid = useId();
  const [pending, setPending] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: RequestAction, reason = "") {
    setPending(true);
    setError(null);
    const res = await postJson(`/api/requests/${requestId}/status`, { action, reason });
    setPending(false);
    if (res.ok) {
      setDeclining(false);
      router.refresh();
    } else setError(res.code);
  }

  const errorText = error ? (Object.hasOwn(m.errors, error) ? m.errors[error as keyof typeof m.errors] : m.errors.server_error) : null;
  if (actions.length === 0) return null;

  return (
    <div className={styles.actions}>
      <div aria-live="polite">
        {errorText ? (
          <p role="alert" className={styles.error}>
            {errorText}
          </p>
        ) : null}
      </div>
      {declining ? (
        <form
          className={styles.declineForm}
          onSubmit={(e) => {
            e.preventDefault();
            void run("decline", String(new FormData(e.currentTarget).get("reason") ?? ""));
          }}
        >
          <label htmlFor={`${uid}-reason`}>{m.reasonLabel}</label>
          <textarea id={`${uid}-reason`} name="reason" rows={3} maxLength={500} className={styles.textarea} />
          <div className={styles.buttons}>
            <button type="submit" className={styles.danger} disabled={pending}>
              {m.confirmDecline}
            </button>
            <button type="button" className={styles.secondary} onClick={() => setDeclining(false)} disabled={pending}>
              {m.keep}
            </button>
          </div>
        </form>
      ) : (
        <div className={styles.buttons}>
          {actions.map((a) => (
            <button
              key={a}
              type="button"
              className={a === "accept" || a === "complete" ? styles.primary : a === "cancel" || a === "decline" ? styles.danger : styles.secondary}
              disabled={pending}
              onClick={() => (a === "decline" ? setDeclining(true) : void run(a))}
            >
              {m.actions[a]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
