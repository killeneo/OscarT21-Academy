"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CONTACT_TIME_MAX } from "@/lib/requests/validate";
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
  /** The sender is both a client and a parent (ADR 0013): the form asks whom the request is for. */
  askForWhom?: boolean;
};

/** Request form on the specialist page. Sending is not a purchase: nothing is paid and no time is booked. */
export function RequestForm({ lang, m, specialistId, categories, defaultDirection, defaultName, askForWhom = false }: Props) {
  const uid = useId();
  const f = m.form;
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The parent's children. Picking one fills "convenient time" with an editable copy of its weekly schedule (when it has
  // one) and offers to pass the child's card to the specialist, which needs its own tick (consent).
  const [schedules, setSchedules] = useState<{ id: string; title: string; summary: string }[]>([]);
  const [scheduleId, setScheduleId] = useState("");
  const [contactTime, setContactTime] = useState("");
  const [forWhom, setForWhom] = useState<"self" | "child">(askForWhom ? "self" : "child");
  const [shareChild, setShareChild] = useState(false);
  const typed = useRef(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/children?lang=${encodeURIComponent(lang)}`, { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { children?: { id: string; title: string; summary: string }[] } | null) => {
        const list = Array.isArray(data?.children) ? data.children : [];
        if (!live || list.length === 0) return;
        setSchedules(list);
        // Prefill with the first child and its schedule unless the parent already typed; they can change or remove it.
        if (typed.current) return;
        setScheduleId(list[0].id);
        setContactTime(list[0].summary);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [lang]);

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
      ...(askForWhom ? { forWhom: String(data.get("forWhom") ?? "") } : {}),
      // The card goes only with the consent ticked, and only with a request for a child.
      ...(childAsked && scheduleId && shareChild ? { childId: scheduleId, shareChild: true } : {}),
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

  const childAsked = schedules.length > 0 && forWhom === "child";
  const pickedChild = schedules.find((c) => c.id === scheduleId) ?? null;
  const errorText = error ? (Object.hasOwn(m.errors, error) ? m.errors[error as keyof typeof m.errors] : m.errors.server_error) : null;

  return (
    <>
      <p style={{ marginBottom: 12 }}>{f.intro}</p>
      <div aria-live="polite">
        {errorText ? (
          <p className={styles.alert}>
            {errorText}
          </p>
        ) : null}
      </div>
      <form className={styles.form} onSubmit={onSubmit}>
        {askForWhom ? (
          <fieldset className={styles.choiceGroup}>
            <legend className={styles.legend}>{f.forWhom}</legend>
            {(["self", "child"] as const).map((w) => (
              <div key={w} className={styles.choice}>
                <input id={`${uid}-for-${w}`} type="radio" name="forWhom" value={w} defaultChecked={w === "self"} onChange={() => setForWhom(w)} required />
                <label htmlFor={`${uid}-for-${w}`} className={styles.choiceText}>
                  {f.forWhomOptions[w]}
                </label>
              </div>
            ))}
          </fieldset>
        ) : null}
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
        {childAsked ? (
          <div className={styles.field}>
            <label htmlFor={`${uid}-sched`}>{f.child}</label>
            <select
              id={`${uid}-sched`}
              className={styles.input}
              value={scheduleId}
              aria-controls={`${uid}-time`}
              onChange={(e) => {
                setScheduleId(e.target.value);
                const summary = schedules.find((c) => c.id === e.target.value)?.summary ?? "";
                if (summary || !typed.current) setContactTime(summary);
              }}
            >
              <option value="">{f.childNone}</option>
              {schedules.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
            {pickedChild ? (
              <label className={styles.checkLine} style={{ marginTop: 8 }}>
                <input type="checkbox" name="shareChild" checked={shareChild} onChange={(e) => setShareChild(e.target.checked)} aria-describedby={`${uid}-share-hint`} />
                <span>{f.shareChild.replace("{name}", pickedChild.title)}</span>
              </label>
            ) : null}
            {pickedChild ? (
              <p id={`${uid}-share-hint`} className={styles.hint}>
                {f.shareChildHint}
              </p>
            ) : null}
          </div>
        ) : null}
        <div className={styles.field}>
          <label htmlFor={`${uid}-time`}>{f.time}</label>
          <input
            id={`${uid}-time`}
            name="contactTime"
            className={styles.input}
            maxLength={CONTACT_TIME_MAX}
            value={contactTime}
            onChange={(e) => {
              typed.current = true;
              setContactTime(e.target.value);
            }}
            aria-describedby={`${uid}-time-hint`}
          />
          <p id={`${uid}-time-hint`} className={styles.hint}>
            {childAsked && pickedChild?.summary ? f.scheduleHint : f.timeHint}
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
