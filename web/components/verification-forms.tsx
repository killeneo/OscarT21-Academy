"use client";

import { useRouter } from "next/navigation";
import { useContext, useId, useRef, useState } from "react";
import type { Messages } from "@/lib/i18n";
import { postJson } from "./recovery-forms";
import styles from "./requests.module.css";
import v from "./verification.module.css";
import { UploadPrepareContext } from "./upload-prepare";

type M = Messages["verification"];

function errorText(m: M, code: string | null): string | null {
  if (!code) return null;
  return Object.hasOwn(m.errors, code) ? m.errors[code as keyof M["errors"]] : m.errors.server_error;
}

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

/**
 * Uploads one file as the raw request body; the kind and the name travel in headers, never in the URL. A group, not a
 * form of its own, so it can also sit inside the specialist questionnaire.
 */
export function UploadForm({ m, maxDocuments }: { m: M; maxDocuments: number }) {
  const router = useRouter();
  const uid = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState("diploma");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const prepare = useContext(UploadPrepareContext);

  async function upload() {
    const file = fileRef.current?.files?.[0];
    setDone(false);
    if (!file) {
      setError("file_required");
      fileRef.current?.focus();
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("file_too_large");
      return;
    }
    setPending(true);
    setError(null);
    try {
      // In a questionnaire not saved yet: save it as a draft first; it shows its own error when it cannot.
      if (prepare && !(await prepare())) return;
      const res = await fetch("/api/verification/documents", {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Document-Kind": kind,
          "X-File-Name": encodeURIComponent(file.name),
        },
        body: file,
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: string } } | null;
      if (res.ok && data?.ok) {
        if (fileRef.current) fileRef.current.value = "";
        setDone(true);
        router.refresh();
      } else setError(data?.error?.code ?? "server_error");
    } catch {
      setError("network");
    } finally {
      setPending(false);
    }
  }

  const err = errorText(m, error);
  const fileError = error === "file_required" || error === "file_too_large" || error === "unsupported_file";
  return (
    <div className={v.upload} role="group" aria-label={m.uploadTitle}>
      <div aria-live="polite">
        {err ? (
          <p id={`${uid}-error`} className={styles.error}>
            {err}
          </p>
        ) : null}
        {done ? (
          <p className={v.ok}>
            {m.uploaded}
          </p>
        ) : null}
      </div>
      <div className={v.field}>
        <label htmlFor={`${uid}-kind`}>{m.kind}</label>
        <select id={`${uid}-kind`} className={v.input} value={kind} onChange={(e) => setKind(e.target.value)}>
          {Object.entries(m.kinds).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className={v.field}>
        <label htmlFor={`${uid}-file`}>{m.file}</label>
        <input
          ref={fileRef}
          id={`${uid}-file`}
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
          className={v.input}
          aria-describedby={fileError ? `${uid}-error ${uid}-hint` : `${uid}-hint`}
          aria-invalid={fileError ? true : undefined}
        />
        <p id={`${uid}-hint`} className={v.hint}>
          {fill(m.fileHint, { max: maxDocuments })}
        </p>
      </div>
      <div className={styles.buttons}>
        <button type="button" className={styles.primary} disabled={pending} onClick={() => void upload()}>
          {pending ? m.uploading : m.upload}
        </button>
      </div>
    </div>
  );
}

/** Deletes one own document after a confirmation. */
export function DeleteDocumentButton({ m, id, name }: { m: M; id: string; name: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (!window.confirm(fill(m.removeConfirm, { name }))) return;
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/verification/documents/${encodeURIComponent(id)}`, { method: "DELETE" });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: string } } | null;
      if (res.ok && data?.ok) router.refresh();
      else setError(data?.error?.code ?? "server_error");
    } catch {
      setError("network");
    } finally {
      setPending(false);
    }
  }

  const err = errorText(m, error);
  return (
    <>
      <button type="button" className={styles.danger} onClick={() => void run()} disabled={pending} aria-label={`${m.remove}: ${name}`}>
        {m.remove}
      </button>
      {err ? (
        <span role="alert" className={styles.error}>
          {err}
        </span>
      ) : null}
    </>
  );
}

/** Sends the questionnaire for review. The server runs the pre-check and may refuse with what is missing. */
export function SubmitReview({ m, disabled, describedBy }: { m: M; disabled: boolean; describedBy?: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function run() {
    setPending(true);
    setError(null);
    const res = await postJson("/api/verification/submit", {});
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
          <p className={styles.error}>
            {err}
          </p>
        ) : null}
        {done ? (
          <p className={v.ok}>
            {m.submitted}
          </p>
        ) : null}
      </div>
      <div className={styles.buttons}>
        <button type="button" className={styles.primary} onClick={() => void run()} disabled={pending || disabled} aria-describedby={describedBy}>
          {pending ? m.submitting : m.submit}
        </button>
      </div>
    </div>
  );
}
