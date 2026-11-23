"use client";

import { useId, useState, type FormEvent } from "react";
import type { Messages } from "@/lib/i18n";
import { postJson } from "./recovery-forms";
import styles from "./auth.module.css";

type Props = {
  lang: string;
  m: Messages["requests"];
  specialistId: string;
  categories: { slug: string; name: string }[];
  defaultDirection: string;
  defaultName: string;
};

/** Request form on the specialist page. Sending is not a purchase: nothing is paid and no time is booked. */
export function RequestForm({ lang, m, specialistId, categories, defaultDirection, defaultName }: Props) {
  const uid = useId();
  const f = m.form;
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    const res = await postJson("/api/requests", {
      specialistId,
      contactName: String(data.get("contactName") ?? ""),
      contactPhone: String(data.get("contactPhone") ?? ""),
      helpDirection: String(data.get("helpDirection") ?? ""),
      preferredFormat: String(data.get("preferredFormat") ?? ""),
      contactTime: String(data.get("contactTime") ?? ""),
      comment: String(data.get("comment") ?? ""),
    });
    setPending(false);
    if (res.ok) setSent(true);
    else setError(res.code);
  }

  if (sent) {
    return (
      <div role="status">
        <p className={styles.notice}>
          <strong>{f.sentTitle}.</strong> {f.sentText}
        </p>
        <p style={{ marginTop: 12 }}>
          <a href={`/${lang}/requests`}>{f.myRequests}</a>
        </p>
      </div>
    );
  }

  const errorText = error ? (Object.hasOwn(m.errors, error) ? m.errors[error as keyof typeof m.errors] : m.errors.server_error) : null;

  return (
    <>
      <p style={{ marginBottom: 12 }}>{f.intro}</p>
      <div aria-live="polite">
        {errorText ? (
          <p role="alert" className={styles.alert}>
            {errorText}
          </p>
        ) : null}
      </div>
      <form className={styles.form} onSubmit={onSubmit}>
        <div className={styles.field}>
          <label htmlFor={`${uid}-name`}>{f.name}</label>
          <input id={`${uid}-name`} name="contactName" className={styles.input} autoComplete="name" maxLength={80} defaultValue={defaultName} required />
        </div>
        <div className={styles.field}>
          <label htmlFor={`${uid}-phone`}>{f.phone}</label>
          <input
            id={`${uid}-phone`}
            name="contactPhone"
            type="tel"
            className={styles.input}
            autoComplete="tel"
            inputMode="tel"
            maxLength={30}
            placeholder="+998 90 123-45-67"
            aria-describedby={`${uid}-phone-hint`}
            required
          />
          <p id={`${uid}-phone-hint`} className={styles.hint}>
            {f.phoneHint}
          </p>
        </div>
        <div className={styles.field}>
          <label htmlFor={`${uid}-dir`}>{f.direction}</label>
          <select id={`${uid}-dir`} name="helpDirection" className={styles.input} defaultValue={defaultDirection} required>
            {categories.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor={`${uid}-fmt`}>{f.format}</label>
          <select id={`${uid}-fmt`} name="preferredFormat" className={styles.input} defaultValue="any" required>
            <option value="any">{m.formats.any}</option>
            <option value="online">{m.formats.online}</option>
            <option value="offline">{m.formats.offline}</option>
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor={`${uid}-time`}>{f.time}</label>
          <input id={`${uid}-time`} name="contactTime" className={styles.input} maxLength={100} aria-describedby={`${uid}-time-hint`} />
          <p id={`${uid}-time-hint`} className={styles.hint}>
            {f.timeHint}
          </p>
        </div>
        <div className={styles.field}>
          <label htmlFor={`${uid}-comment`}>{f.comment}</label>
          <textarea id={`${uid}-comment`} name="comment" className={styles.input} rows={4} maxLength={1000} aria-describedby={`${uid}-comment-hint`} />
          <p id={`${uid}-comment-hint`} className={styles.hint}>
            {f.commentHint}
          </p>
        </div>
        <button type="submit" className={styles.submit} disabled={pending}>
          {pending ? f.sending : f.submit}
        </button>
      </form>
    </>
  );
}
