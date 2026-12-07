"use client";

import { useId, useRef, useState } from "react";
import type { Messages } from "@/lib/i18n";
import styles from "./auth.module.css";
import { AvatarFace } from "./icons";

type PM = Messages["onboarding"]["photo"];
export type PhotoState = "none" | "approved" | "pending";

const MAX_SIDE = 800;
/** Photo upload is switched off for now (2026-12-06): the button stays visible but disabled, with a note. */
const UPLOAD_ENABLED = false;

/**
 * Redraws the chosen picture on a canvas: the camera's rotation is applied, it is scaled down to at most 800 px and
 * saved as JPEG, which also drops every metadata block (location, camera). The server cleans it again anyway.
 */
async function prepare(file: File): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", 0.88));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * The profile photo of the own specialist profile: upload (sent at once, it waits for a moderator), replace, remove.
 * Needs a saved profile; before that only a hint is shown. Status is said in text, never by the picture alone.
 */
export function PhotoField({ m, profileId, initial, gender, disabled, hint }: { m: PM; profileId: string | null; initial: PhotoState; gender: "male" | "female" | null; disabled: boolean; hint?: string | null }) {
  const uid = useId();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<PhotoState>(initial);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const errorText = (code: string) => (Object.hasOwn(m.errors, code) ? m.errors[code as keyof PM["errors"]] : m.errors.server_error);

  async function upload(file: File) {
    setMessage(null);
    if (!["image/jpeg", "image/png"].includes(file.type)) {
      setMessage({ ok: false, text: m.errors.unsupported_file });
      return;
    }
    setBusy(true);
    try {
      const blob = await prepare(file);
      if (!blob) {
        setMessage({ ok: false, text: m.errors.read_failed });
        return;
      }
      const res = await fetch("/api/profile/photo", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: string } } | null;
      if (res.ok && data?.ok) {
        setState("pending");
        setVersion((v) => v + 1);
        setMessage({ ok: true, text: m.uploaded });
      } else {
        setMessage({ ok: false, text: errorText(data?.error?.code ?? "server_error") });
      }
    } catch {
      setMessage({ ok: false, text: m.errors.network });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function remove() {
    setMessage(null);
    setBusy(true);
    try {
      const res = await fetch("/api/profile/photo", { method: "DELETE" });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: string } } | null;
      if (res.ok && data?.ok) {
        setState("none");
        setMessage({ ok: true, text: m.removed });
      } else {
        setMessage({ ok: false, text: errorText(data?.error?.code ?? "server_error") });
      }
    } catch {
      setMessage({ ok: false, text: m.errors.network });
    } finally {
      setBusy(false);
    }
  }

  const src = profileId && state !== "none" ? `/api/specialists/${profileId}/photo?${state === "pending" ? "pending=1&" : ""}v=${version}` : null;

  return (
    <div className={styles.field} role="group" aria-labelledby={`${uid}-l`} aria-describedby={hint === null ? `${uid}-s` : `${uid}-h ${uid}-s`}>
      <span id={`${uid}-l`} className={styles.legend}>
        {m.label} <span className={styles.optional}>({m.optional})</span>
      </span>
      {hint === null ? null : (
        <p id={`${uid}-h`} className={styles.hint}>
          {!UPLOAD_ENABLED ? (hint ?? m.unavailableHint) : profileId ? m.hint : m.saveFirst}
        </p>
      )}
      <div className={styles.photoRow}>
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- a private, session-checked image; no optimizer.
          <img src={src} alt={m.alt} className={styles.photo} width={96} height={96} />
        ) : (
          <AvatarFace tone="teal" gender={gender} className={styles.photoPlaceholder} aria-hidden="true" />
        )}
        <div style={{ display: "grid", gap: 8 }}>
          <p id={`${uid}-s`} className={styles.hint} style={{ margin: 0 }}>
            {state === "pending" ? m.pending : state === "approved" ? m.approved : m.none}
          </p>
          {!UPLOAD_ENABLED ? (
            <div className={styles.photoActions}>
              <button type="button" className={styles.secondaryBtn} disabled aria-describedby={`${uid}-u`}>
                {m.choose}
              </button>
              <span id={`${uid}-u`} className={styles.hint} style={{ margin: 0, alignSelf: "center" }}>
                {m.unavailable}
              </span>
              {profileId && state !== "none" ? (
                <button type="button" className={styles.secondaryBtn} disabled={disabled || busy} onClick={() => void remove()}>
                  {m.remove}
                </button>
              ) : null}
            </div>
          ) : profileId ? (
            <div className={styles.photoActions}>
              <input
                ref={input}
                id={`${uid}-file`}
                type="file"
                accept="image/jpeg,image/png"
                className={styles.visuallyHidden}
                tabIndex={-1}
                aria-hidden="true"
                disabled={disabled || busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void upload(f);
                }}
              />
              <button type="button" className={styles.secondaryBtn} disabled={disabled || busy} onClick={() => input.current?.click()}>
                {busy ? m.uploading : state === "none" ? m.choose : m.replace}
              </button>
              {state !== "none" ? (
                <button type="button" className={styles.secondaryBtn} disabled={disabled || busy} onClick={() => void remove()}>
                  {m.remove}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      <div aria-live="polite">{message ? <p className={message.ok ? styles.notice : styles.alert}>{message.text}</p> : null}</div>
    </div>
  );
}
