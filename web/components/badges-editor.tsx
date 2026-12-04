"use client";

import { useId, useState, type FormEvent } from "react";
import type { Messages } from "@/lib/i18n";
import type { Badges } from "@/lib/profile/badges";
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

/**
 * Picker of profile badges (ADR 0012): a group of icon tiles per category, the "show badges in my profile" checkbox
 * (off by default) under them, a separate consent for features / ways of communicating and a delete button. A child
 * has no professional roles. The server checks the same rules.
 */
export function BadgesEditor({ m, mode, initial, consentAt, url, errors }: { m: BM; mode: BadgesMode; initial: Badges; consentAt: string | null; url: string; errors: Errors }) {
  const a = useAction();
  const uid = useId();
  const groups: BadgeGroup[] = mode === "child" ? ["features", "communication"] : ["features", "communication", "roles"];
  const [picked, setPicked] = useState<Record<BadgeGroup, string[]>>({ features: initial.features, communication: initial.communication, roles: initial.roles });
  const [show, setShow] = useState(initial.showInProfile);
  const hadConsent = initial.features.length + initial.communication.length > 0;
  const [consent, setConsent] = useState(hadConsent);
  const sensitive = picked.features.length + picked.communication.length > 0;
  const needConsent = sensitive && !consent;
  const hasAny = initial.features.length + initial.communication.length + initial.roles.length > 0;
  const showHint = mode === "specialist" ? m.showHintSpecialist : mode === "child" ? m.showHintChild : m.showHintClient;

  const toggle = (g: BadgeGroup, slug: string, on: boolean) =>
    setPicked((p) => ({ ...p, [g]: on ? [...p[g], slug] : p[g].filter((x) => x !== slug) }));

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
        const body = { ...picked, ...(mode === "child" ? { roles: [] } : {}), showInProfile: show, consent: sensitive };
        const empty = picked.features.length + picked.communication.length + (mode === "child" ? 0 : picked.roles.length) === 0;
        void a.run("POST", url, body, empty ? m.cleared : m.saved);
      }}
    >
      <Feedback error={a.error} done={a.done} errors={{ ...errors, consent_required: m.consentRequired }} />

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
                    <input id={id} type="checkbox" checked={picked[g].includes(slug)} onChange={(e) => toggle(g, slug, e.target.checked)} />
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

      <label htmlFor={`${uid}-show`} className={`${v.check} ${styles.toggle}`}>
        <input id={`${uid}-show`} type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} aria-describedby={`${uid}-show-h`} style={{ width: 20, height: 20 }} />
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
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              aria-describedby={`${uid}-consent-h`}
              aria-invalid={needConsent && a.error === "consent_required" ? true : undefined}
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
                setPicked({ features: [], communication: [], roles: [] });
                setShow(false);
                setConsent(false);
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
