"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Messages } from "@/lib/i18n";
import styles from "./requests.module.css";
import v from "./verification.module.css";

type PM = Messages["moderation"]["photo"];

/** The shown and the pending photo of a profile, with approve / reject for the pending one. The server checks the role. */
export function ModerationPhoto({ profileId, hasPhoto, hasPending, m }: { profileId: string; hasPhoto: boolean; hasPending: boolean; m: PM }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function decide(approve: boolean) {
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/moderation/specialists/${profileId}/photo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approve }),
      });
      if (res.ok) {
        setMessage({ ok: true, text: approve ? m.approved : m.rejected });
        router.refresh();
      } else {
        setMessage({ ok: false, text: m.error });
      }
    } catch {
      setMessage({ ok: false, text: m.error });
    } finally {
      setPending(false);
    }
  }

  const img = (src: string, alt: string) => (
    // eslint-disable-next-line @next/next/no-img-element -- a staff-only, session-checked image.
    <img src={src} alt={alt} width={120} height={120} style={{ width: 120, height: 120, objectFit: "cover", borderRadius: 12 }} />
  );

  return (
    <div className={v.section} style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 24 }}>
        <figure style={{ margin: 0, display: "grid", gap: 6 }}>
          {hasPhoto ? img(`/api/specialists/${profileId}/photo`, m.current) : <p className={v.intro}>{m.none}</p>}
          <figcaption className={v.hint}>{m.current}</figcaption>
        </figure>
        {hasPending ? (
          <figure style={{ margin: 0, display: "grid", gap: 6 }}>
            {img(`/api/specialists/${profileId}/photo?pending=1`, m.pending)}
            <figcaption className={v.hint}>{m.pending}</figcaption>
          </figure>
        ) : null}
      </div>
      {hasPending ? (
        <>
          <p className={v.intro}>{m.pendingNote}</p>
          <div className={styles.buttons}>
            <button type="button" className={styles.primary} disabled={pending} onClick={() => void decide(true)}>
              {m.approve}
            </button>
            <button type="button" className={styles.secondary} disabled={pending} onClick={() => void decide(false)}>
              {m.reject}
            </button>
          </div>
        </>
      ) : null}
      <div aria-live="polite">{message ? <p className={message.ok ? v.ok : v.hint}>{message.text}</p> : null}</div>
    </div>
  );
}
