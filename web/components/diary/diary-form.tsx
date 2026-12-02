"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import type { Messages } from "@/lib/i18n";
import { GRADES, TEXT_MAX, TOPIC_MAX, type EntryInput } from "@/lib/diary/validate";
import styles from "../requests.module.css";
import v from "../verification.module.css";

type DM = Messages["diary"];

async function send(method: "POST" | "DELETE", url: string, body?: unknown): Promise<{ ok: boolean; code: string; issue?: string }> {
  try {
    const res = await fetch(url, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: string; issue?: string } } | null;
    return res.ok && data?.ok ? { ok: true, code: "" } : { ok: false, code: data?.error?.code ?? "server_error", issue: data?.error?.issue };
  } catch {
    return { ok: false, code: "network" };
  }
}

/**
 * A diary entry form for the specialist: a new entry, or an existing one (the same date replaces it). The topic is
 * required; the field with an error gets the focus and the message.
 */
export function DiaryEntryForm({ m, seriesId, initial, today, onDone }: { m: DM; seriesId: string; initial?: EntryInput; today: string; onDone?: () => void }) {
  const uid = useId();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ text: string; field: string | null } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const id = (f: string) => `${uid}-${f}`;

  return (
    <form
      className={v.upload}
      noValidate
      aria-labelledby={id("title")}
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        setPending(true);
        setError(null);
        setDone(null);
        const r = await send("POST", `/api/diary/${seriesId}`, {
          lessonDate: String(f.get("lessonDate") ?? ""),
          topic: String(f.get("topic") ?? ""),
          homework: String(f.get("homework") ?? ""),
          grade: String(f.get("grade") ?? ""),
          comment: String(f.get("comment") ?? ""),
        });
        setPending(false);
        if (r.ok) {
          if (!initial) form.reset();
          setDone(m.saved);
          router.refresh();
          onDone?.();
          return;
        }
        const field = r.code === "invalid_input" && r.issue && r.issue !== "shape" ? r.issue : null;
        const text = field ? (m.issues as Record<string, string>)[field] : ((m.errors as Record<string, string>)[r.code] ?? m.errors.server_error);
        setError({ text, field });
        if (field) requestAnimationFrame(() => document.getElementById(id(field === "date" ? "lessonDate" : field))?.focus());
      }}
    >
      <h3 id={id("title")} className={v.docName}>
        {initial ? m.editTitle : m.newTitle}
      </h3>
      <div aria-live="polite">
        {error ? (
          <p role="alert" className={styles.error}>
            {error.text}
          </p>
        ) : null}
        {done ? <p className={v.hint}>{done}</p> : null}
      </div>
      <div className={v.field}>
        <label htmlFor={id("lessonDate")}>{m.date}</label>
        <input
          id={id("lessonDate")}
          name="lessonDate"
          type="date"
          className={v.input}
          required
          defaultValue={initial?.lessonDate ?? today}
          readOnly={Boolean(initial)}
          aria-invalid={error?.field === "date" || undefined}
        />
      </div>
      <div className={v.field}>
        <label htmlFor={id("topic")}>{m.topic}</label>
        <input id={id("topic")} name="topic" className={v.input} required maxLength={TOPIC_MAX} defaultValue={initial?.topic ?? ""} aria-invalid={error?.field === "topic" || undefined} />
      </div>
      <div className={v.field}>
        <label htmlFor={id("homework")}>{m.homework}</label>
        <textarea id={id("homework")} name="homework" rows={3} className={styles.textarea} maxLength={TEXT_MAX} defaultValue={initial?.homework ?? ""} aria-invalid={error?.field === "homework" || undefined} />
      </div>
      <div className={v.field}>
        <label htmlFor={id("grade")}>{m.grade}</label>
        <select id={id("grade")} name="grade" className={v.input} defaultValue={initial?.grade ?? ""} aria-describedby={id("grade-hint")} aria-invalid={error?.field === "grade" || undefined}>
          <option value="">{m.noGrade}</option>
          {GRADES.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
        <p id={id("grade-hint")} className={v.hint}>
          {m.gradeHint}
        </p>
      </div>
      <div className={v.field}>
        <label htmlFor={id("comment")}>{m.comment}</label>
        <textarea
          id={id("comment")}
          name="comment"
          rows={3}
          className={styles.textarea}
          maxLength={TEXT_MAX}
          defaultValue={initial?.comment ?? ""}
          aria-describedby={id("comment-hint")}
          aria-invalid={error?.field === "comment" || undefined}
        />
        <p id={id("comment-hint")} className={v.hint}>
          {m.privacyHint}
        </p>
      </div>
      <div className={styles.buttons}>
        <button type="submit" className={styles.primary} disabled={pending}>
          {m.save}
        </button>
        {initial && onDone ? (
          <button type="button" className={styles.secondary} onClick={onDone}>
            {m.cancel}
          </button>
        ) : null}
      </div>
    </form>
  );
}

/** Edit and delete buttons of one entry (specialist, active series). */
export function DiaryEntryTools({ m, seriesId, entry, today, label }: { m: DM; seriesId: string; entry: EntryInput & { id: string }; today: string; label: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (editing) return <DiaryEntryForm m={m} seriesId={seriesId} initial={entry} today={today} onDone={() => setEditing(false)} />;
  return (
    <div>
      <div aria-live="polite">
        {error ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}
      </div>
      <div className={styles.buttons} style={{ marginTop: 8 }}>
        <button type="button" className={styles.secondary} onClick={() => setEditing(true)} aria-label={`${m.edit}: ${label}`}>
          {m.edit}
        </button>
        <button
          type="button"
          className={styles.danger}
          aria-label={`${m.remove}: ${label}`}
          onClick={async () => {
            if (!window.confirm(m.removeConfirm)) return;
            const r = await send("DELETE", `/api/diary/${seriesId}/entries/${entry.id}`);
            if (r.ok) router.refresh();
            else setError((m.errors as Record<string, string>)[r.code] ?? m.errors.server_error);
          }}
        >
          {m.remove}
        </button>
      </div>
    </div>
  );
}
