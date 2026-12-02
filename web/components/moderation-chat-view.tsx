"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import type { Messages } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/requests/chat-service";
import type { RequestStatus } from "@/lib/requests/state";
import { ChatItem } from "./request-chat";
import styles from "./chat.module.css";

type Props = {
  requestId: string;
  locale: string;
  t: Messages["chat"];
  statuses: Messages["requests"]["statuses"];
  /** A suggested reason (e.g. "Complaint …" when opened from a complaint card); the moderator can change it. */
  initialReason?: string;
};
type Loaded = { status: RequestStatus; specialistName: string; messages: ChatMessage[]; truncated: boolean };

/**
 * A moderator opens a chat read-only after stating a reason; the server records the reason in the audit log before
 * returning anything. The texts are kept in memory only (nothing is cached or put in the URL).
 */
export function ModerationChatView({ requestId, locale, t, statuses, initialReason = "" }: Props) {
  const uid = useId();
  const [reason, setReason] = useState(initialReason);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  async function open(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/moderation/requests/${requestId}/chat`, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const body = (await res.json().catch(() => null)) as ({ ok?: boolean; error?: { code?: string } } & Partial<Loaded>) | null;
      if (res.ok && body?.ok) {
        setData(body as Loaded);
        window.requestAnimationFrame(() => headingRef.current?.focus());
      } else setError(body?.error?.code ?? "server_error");
    } catch {
      setError("network");
    }
    setPending(false);
  }

  const errorText = error ? (Object.hasOwn(t.errors, error) ? t.errors[error as keyof typeof t.errors] : t.errors.server_error) : null;

  if (!data) {
    return (
      <form className={styles.reasonForm} onSubmit={open}>
        <label htmlFor={`${uid}-reason`} className={styles.label}>
          {t.moderation.reasonLabel}
        </label>
        <p id={`${uid}-hint`} className={styles.hint}>
          {t.moderation.reasonHint}
        </p>
        <input
          id={`${uid}-reason`}
          className={styles.reasonInput}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          minLength={5}
          maxLength={500}
          required
          aria-describedby={`${uid}-hint${errorText ? ` ${uid}-error` : ""}`}
          aria-invalid={error === "reason_required" ? true : undefined}
        />
        <div aria-live="assertive">
          {errorText ? (
            <p role="alert" id={`${uid}-error`} className={styles.error}>
              {errorText}
            </p>
          ) : null}
        </div>
        <div className={styles.row}>
          <button type="submit" className={styles.primary} disabled={pending}>
            {pending ? t.loading : t.moderation.openButton}
          </button>
        </div>
      </form>
    );
  }

  const labels = { locale, names: { parent: t.parent, specialist: `${t.specialist}: ${data.specialistName}` } };
  return (
    <section aria-labelledby={`${uid}-title`} className={styles.chat}>
      <h2 id={`${uid}-title`} ref={headingRef} tabIndex={-1} className={styles.title}>
        {t.title} · {statuses[data.status]}
      </h2>
      <p className={styles.muted}>{t.readOnly}</p>
      {data.truncated ? <p className={styles.muted}>{t.moderation.truncated}</p> : null}
      {data.messages.length === 0 ? (
        <p className={styles.muted}>{t.empty}</p>
      ) : (
        <ol className={styles.list} aria-label={t.logLabel}>
          {data.messages.map((m) => (
            <ChatItem key={m.id} m={m} t={t} labels={labels} requestId={requestId} viewer={null} canWrite={false} editing={false} busy={false} />
          ))}
        </ol>
      )}
    </section>
  );
}
