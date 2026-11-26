"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import type { Messages } from "@/lib/i18n";
import styles from "./requests.module.css";
import v from "./verification.module.css";

type Props = {
  profileId: string;
  actions: string[];
  m: Messages["moderation"];
  /** Where decisions go; specialists by default, organizations pass their own endpoint and button labels. */
  endpoint?: string;
  labels?: Record<string, string>;
  /** Hint under the reason field (organizations use their own). */
  reasonHint?: string;
};

/** Every decision except approval needs a reason. */
const needsReason = (action: string) => action !== "approve";

/** Decision buttons of one profile. The server decides what is allowed; this only offers what it would accept. */
export function ModerationDecision({ profileId, actions, m, endpoint = "/api/moderation/specialists", labels, reasonHint }: Props) {
  const router = useRouter();
  const uid = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [reason, setReason] = useState("");

  async function run(action: string) {
    setDone(false);
    if (needsReason(action) && reason.trim() === "") {
      setError("reason_required");
      document.getElementById(`${uid}-reason`)?.focus();
      return;
    }
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`${endpoint}/${encodeURIComponent(profileId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, reason }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: string } } | null;
      if (res.ok && data?.ok) {
        setDone(true);
        setReason("");
        router.refresh();
      } else setError(data?.error?.code ?? "server_error");
    } catch {
      setError("network");
    } finally {
      setPending(false);
    }
  }

  const errorText = error ? (Object.hasOwn(m.errors, error) ? m.errors[error as keyof typeof m.errors] : m.errors.server_error) : null;

  return (
    <div className={v.upload}>
      <div aria-live="polite">
        {errorText ? (
          <p role="alert" className={styles.error}>
            {errorText}
          </p>
        ) : null}
        {done ? (
          <p role="status" className={v.ok}>
            {m.done}
          </p>
        ) : null}
      </div>
      {actions.length === 0 ? <p className={v.intro}>{m.noDecision}</p> : null}
      {actions.length > 0 ? (
        <>
          <div className={v.field}>
            <label htmlFor={`${uid}-reason`}>{m.reasonLabel}</label>
            <textarea
              id={`${uid}-reason`}
              rows={4}
              maxLength={1000}
              className={styles.textarea}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-describedby={`${uid}-hint`}
              aria-invalid={error === "reason_required" ? true : undefined}
            />
            <p id={`${uid}-hint`} className={v.hint}>
              {reasonHint ?? m.reasonHint}
            </p>
          </div>
          <div className={styles.buttons}>
            {actions.map((a) => (
              <button key={a} type="button" className={a === "approve" ? styles.primary : a === "request_documents" ? styles.secondary : styles.danger} disabled={pending} onClick={() => void run(a)}>
                {labels?.[a] ?? m.actions[a as keyof typeof m.actions] ?? a}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
