"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import type { Messages } from "@/lib/i18n";
import { postJson } from "./recovery-forms";
import styles from "./requests.module.css";
import v from "./verification.module.css";

type M = Messages["notifications"];
const errorText = (m: M, code: string | null) =>
  code ? (Object.hasOwn(m.errors, code) ? m.errors[code as keyof M["errors"]] : m.errors.server_error) : null;

/** Stays on the page after use (disabled), so its confirmation is still announced to screen readers. */
export function MarkAllRead({ m, hasUnread }: { m: M; hasUnread: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setPending(true);
    setError(null);
    const res = await postJson("/api/notifications/read", { all: true });
    setPending(false);
    if (res.ok) {
      setDone(true);
      router.refresh();
    } else setError(res.code);
  }

  const err = errorText(m, error);
  return (
    <div className={styles.actions}>
      <div aria-live="polite">
        {err ? (
          <p role="alert" className={styles.error}>
            {err}
          </p>
        ) : null}
        {done ? (
          <p role="status" className={v.ok}>
            {m.markedAll}
          </p>
        ) : null}
      </div>
      <button type="button" className={styles.secondary} disabled={pending || !hasUnread} onClick={() => void run()}>
        {m.markAll}
      </button>
    </div>
  );
}

/** Opens a notification's page and marks it read on the way (the link works even if marking fails). */
export function NotificationLink({ id, href, label, unread }: { id: string; href: string; label: string; unread: boolean }) {
  return (
    <a
      className={v.link}
      href={href}
      onClick={() => {
        if (!unread) return;
        // Fire-and-forget; keepalive lets the request finish while the browser navigates away.
        void fetch("/api/notifications/read", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [id] }), keepalive: true }).catch(() => {});
      }}
    >
      {label}
    </a>
  );
}

export function NotificationSettingsForm({ m, notifyEmail, locale, locales }: { m: M; notifyEmail: boolean; locale: string; locales: { code: string; label: string }[] }) {
  const uid = useId();
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setPending(true);
    setSaved(false);
    setError(null);
    const res = await postJson("/api/profile/notifications", { notifyEmail: f.get("notifyEmail") === "on", locale: String(f.get("locale") ?? "") });
    setPending(false);
    if (res.ok) setSaved(true);
    else setError(res.code);
  }

  const err = errorText(m, error);
  return (
    <form className={v.upload} onSubmit={onSubmit}>
      <div aria-live="polite">
        {err ? (
          <p role="alert" className={styles.error}>
            {err}
          </p>
        ) : null}
        {saved ? (
          <p role="status" className={v.ok}>
            {m.settings.saved}
          </p>
        ) : null}
      </div>
      <label className={v.check} style={{ alignItems: "center" }}>
        <input type="checkbox" name="notifyEmail" defaultChecked={notifyEmail} style={{ width: 22, height: 22 }} />
        <span>{m.settings.email}</span>
      </label>
      <div className={v.field}>
        <label htmlFor={`${uid}-locale`}>{m.settings.locale}</label>
        <select id={`${uid}-locale`} name="locale" className={v.input} defaultValue={locale}>
          {locales.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
      </div>
      <div className={styles.buttons}>
        <button type="submit" className={styles.primary} disabled={pending}>
          {m.settings.save}
        </button>
      </div>
    </form>
  );
}
