"use client";

import { useId, useState, type FormEvent } from "react";
import type { Messages } from "@/lib/i18n";
import { CONDITIONS_MAX, type Badges } from "@/lib/profile/badges";
import { BadgeIcon } from "./badge-icons";
import { BADGE_GROUPS, badgeText, type BadgeGroup } from "./badge-list";
import { Feedback, useAction, type Errors } from "./cabinet-forms";
import styles from "./badges.module.css";
import req from "./requests.module.css";
import v from "./verification.module.css";

type BM = Messages["badges"];
/** Who the badges are about: decides the groups, the texts and the API. */
export type BadgesMode = "specialist" | "individual" | "child";

const fill = (tpl: string, vars: Record<string, string>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");

/** What the badge fields edit; `consent` is the separate consent for the health-related part. */
export type BadgesValue = { picked: Record<BadgeGroup, string[]>; conditions: string; show: boolean; consent: boolean };

export const badgesValue = (b: Badges): BadgesValue => ({
  picked: { features: b.features, communication: b.communication, roles: b.roles },
  conditions: b.conditions,
  show: b.showInProfile,
  consent: b.features.length + b.communication.length > 0 || b.conditions !== "",
});

/** Features, ways of communicating or conditions are filled in: they need the consent. */
export const badgesSensitive = (x: BadgesValue) => x.picked.features.length + x.picked.communication.length > 0 || x.conditions.trim() !== "";

/** The request body for POST /api/profile/badges (and the `badges` part of the specialist questionnaire). */
export function badgesBody(x: BadgesValue, mode: BadgesMode) {
  const child = mode === "child";
  return {
    ...x.picked,
    ...(child ? { roles: [] } : { conditions: x.conditions }),
    showInProfile: x.show,
    consent: badgesSensitive(x) && x.consent,
  };
}

/**
 * The fields of the badge picker (ADR 0012), controlled: a group of icon tiles per category, the conditions a person
 * needs (not for a child), the "show in my profile" checkbox (off by default) and the separate consent. Used by
 * BadgesEditor (its own form) and inside the specialist questionnaire.
 */
export function BadgesFields({
  m,
  mode,
  value,
  onChange,
  hadConsent,
  consentAt,
  consentInvalid,
}: {
  m: BM;
  mode: BadgesMode;
  value: BadgesValue;
  onChange: (next: BadgesValue) => void;
  /** Stored badges already had the consent: the consent box stays visible even when everything is unticked. */
  hadConsent: boolean;
  consentAt: string | null;
  /** Sent without the consent: the box is marked invalid. */
  consentInvalid: boolean;
}) {
  const uid = useId();
  const groups: BadgeGroup[] = mode === "child" ? ["features", "communication"] : ["features", "communication", "roles"];
  const sensitive = badgesSensitive(value);
  const showHint = mode === "specialist" ? m.showHintSpecialist : mode === "child" ? m.showHintChild : m.showHintClient;
  const toggle = (g: BadgeGroup, slug: string, on: boolean) =>
    onChange({ ...value, picked: { ...value.picked, [g]: on ? [...value.picked[g], slug] : value.picked[g].filter((x) => x !== slug) } });

  return (
    <>
      {groups.map((g) => {
        const head = mode === "child" && g !== "roles" ? m.childGroups[g] : m.groups[g];
        return (
          <fieldset key={g} className={styles.group} aria-describedby={`${uid}-${g}-h`}>
            <legend className={styles.legend}>{head.title}</legend>
            <p id={`${uid}-${g}-h`} className={styles.groupHint}>
              {head.hint}
            </p>
            <div className={styles.grid}>
              {BADGE_GROUPS[g].map((slug) => {
                const t = badgeText(m, g, slug);
                const id = `${uid}-${g}-${slug}`;
                return (
                  <label key={slug} htmlFor={id} className={styles.option}>
                    <input id={id} type="checkbox" checked={value.picked[g].includes(slug)} onChange={(e) => toggle(g, slug, e.target.checked)} />
                    <BadgeIcon slug={slug} className={styles.icon} />
                    <span className={styles.name}>{t.name}</span>
                    {t.hint ? <span className={styles.hint}>{t.hint}</span> : null}
                  </label>
                );
              })}
            </div>
          </fieldset>
        );
      })}

      {mode === "child" ? null : (
        <div className={styles.group}>
          <label htmlFor={`${uid}-cond`} className={styles.legend}>
            {m.conditions}
          </label>
          <p id={`${uid}-cond-h`} className={styles.groupHint}>
            {m.conditionsHint}
          </p>
          <textarea
            id={`${uid}-cond`}
            className={v.input}
            style={{ minHeight: 88, resize: "vertical" }}
            value={value.conditions}
            maxLength={CONDITIONS_MAX}
            rows={3}
            aria-describedby={`${uid}-cond-h`}
            onChange={(e) => onChange({ ...value, conditions: e.target.value })}
          />
        </div>
      )}

      <label htmlFor={`${uid}-show`} className={`${v.check} ${styles.toggle}`}>
        <input
          id={`${uid}-show`}
          type="checkbox"
          checked={value.show}
          onChange={(e) => onChange({ ...value, show: e.target.checked })}
          aria-describedby={`${uid}-show-h`}
          style={{ width: 20, height: 20 }}
        />
        <span>
          <strong>{m.show}</strong>
          <span id={`${uid}-show-h`} className={v.hint} style={{ display: "block", marginTop: 4 }}>
            {showHint}
          </span>
        </span>
      </label>

      {sensitive || hadConsent ? (
        <>
          <label htmlFor={`${uid}-consent`} className={v.check} style={{ marginTop: 12 }}>
            <input
              id={`${uid}-consent`}
              type="checkbox"
              data-badges-consent=""
              checked={value.consent}
              onChange={(e) => onChange({ ...value, consent: e.target.checked })}
              aria-describedby={`${uid}-consent-h`}
              aria-invalid={consentInvalid ? true : undefined}
              style={{ width: 20, height: 20 }}
            />
            <span>{m.consent}</span>
          </label>
          <p id={`${uid}-consent-h`} className={v.hint}>
            {consentAt ? fill(m.consentGiven, { date: consentAt }) : m.consentHint}
          </p>
        </>
      ) : null}

      <p className={styles.note}>
        <span aria-hidden="true" style={{ fontWeight: 800, fontSize: "1.2rem", textAlign: "center" }}>
          i
        </span>
        <span>{m.note}</span>
      </p>
    </>
  );
}

/**
 * Picker of profile badges as its own form (settings): the fields above, a save and a delete button. A child has no
 * professional roles and no conditions. The server checks the same rules.
 */
export function BadgesEditor({ m, mode, initial, consentAt, url, errors }: { m: BM; mode: BadgesMode; initial: Badges; consentAt: string | null; url: string; errors: Errors }) {
  const a = useAction();
  const [value, setValue] = useState<BadgesValue>(() => badgesValue(initial));
  const hadConsent = initial.features.length + initial.communication.length > 0 || initial.conditions !== "";
  const needConsent = badgesSensitive(value) && !value.consent;
  const hasAny = hadConsent || initial.roles.length > 0;

  return (
    <form
      className={v.upload}
      noValidate
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (needConsent) {
          a.setError("consent_required");
          return;
        }
        const body = badgesBody(value, mode);
        const empty = !badgesSensitive(value) && (mode === "child" || value.picked.roles.length === 0);
        void a.run("POST", url, body, empty ? m.cleared : m.saved);
      }}
    >
      <Feedback error={a.error} done={a.done} errors={{ ...errors, consent_required: m.consentRequired }} />

      <BadgesFields m={m} mode={mode} value={value} onChange={setValue} hadConsent={hadConsent} consentAt={consentAt} consentInvalid={needConsent && a.error === "consent_required"} />

      <div className={req.buttons}>
        <button type="submit" className={req.primary} disabled={a.pending}>
          {m.save}
        </button>
        {hasAny ? (
          <button
            type="button"
            className={req.secondary}
            disabled={a.pending}
            onClick={() =>
              void a.run("DELETE", url, undefined, m.cleared, () => {
                setValue({ picked: { features: [], communication: [], roles: [] }, conditions: "", show: false, consent: false });
              })
            }
          >
            {m.clear}
          </button>
        ) : null}
      </div>
    </form>
  );
}
