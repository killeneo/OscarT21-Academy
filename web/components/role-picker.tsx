"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { PERSON_ROLES, type PersonRole, type SignupChoice } from "@/lib/auth/roles";
import type { OrgAudience } from "@/lib/profile/audiences";
import type { Messages } from "@/lib/i18n";
import { DETAIL_GROUPS, type SignupDetails } from "./signup-details";
import { BadgeIcon } from "./badge-icons";
import styles from "./auth.module.css";
import b from "./badges.module.css";

/** The roles shown first, as on the first sign-up form; the others are one click away. */
const MAIN_ROLES: readonly PersonRole[] = ["parent", "specialist", "client"];
/**
 * Not offered on any form (product decision, 2026-12-05): "learner" is not chosen any more. Accounts that already
 * have it keep it (it is preserved when other roles change); new sign-ups start without it.
 */
const HIDDEN_ROLES: readonly PersonRole[] = ["learner"];
/** The roles under which one's own features are offered at sign-up. */
const FEATURE_ROLES: readonly PersonRole[] = ["client", "specialist"];
const MORE_ROLES: readonly PersonRole[] = PERSON_ROLES.filter((r) => !MAIN_ROLES.includes(r) && !HIDDEN_ROLES.includes(r));

type GroupTexts = Messages["badges"]["options"]["features"];

type Props = {
  m: Messages["accountRoles"];
  value: SignupChoice;
  onChange: (next: SignupChoice) => void;
  /** Sign-up offers an organization account too; settings change a person's roles only. */
  allowOrganization: boolean;
  /** Group name when not the person's own (the administrator's form). */
  legend?: string;
  /** Id of the error text, linked while no role is ticked and the form was sent. */
  errorId?: string;
  invalid?: boolean;
  /**
   * Every role in one flat list, "learner" included (the specialist questionnaire, 2026-12-06: the person picks among
   * all ways of taking part). Default: the sign-up layout, main roles first and the others behind "more".
   */
  flat?: boolean;
  /**
   * Sign-up only: optional groups under "for myself" or "specialist" (one's own features, with their consent) and under
   * "organization" (who it works with). Left out in settings, which has its own badges section.
   */
  details?: {
    value: SignupDetails;
    onChange: (next: SignupDetails) => void;
    groups: GroupTexts;
    /** Features ticked without the consent and the form was sent: the consent box is marked and described. */
    consentInvalid?: boolean;
    consentErrorId?: string;
  };
};

/**
 * Who signs up and how they will use the platform (ADR 0013). Native checkboxes with visible text, so the choice is
 * never shown by colour alone and every option has a short explanation read out with it. Several roles can be
 * combined; an organization account cannot, so ticking it disables the personal roles (and unticking brings them
 * back as they were).
 */
export function RolePicker({ m, value, onChange, allowOrganization, legend, errorId, invalid, details, flat = false }: Props) {
  const uid = useId();
  const org = value.kind === "organization";
  const roles = value.kind === "person" ? value.roles : [];
  // The personal roles to restore when the organization box is unticked again.
  const lastRoles = useRef<PersonRole[]>(roles);
  const [moreOpen, setMoreOpen] = useState(() => roles.some((r) => MORE_ROLES.includes(r)));
  const [featuresOpen, setFeaturesOpen] = useState(() => (details?.value.features.length ?? 0) > 0);
  // One's own features are asked once: under "specialist" (behind a button) when it is ticked, else under "for myself".
  const featuresUnder: PersonRole | null = roles.includes("specialist") ? "specialist" : roles.includes("client") ? "client" : null;

  const toggle = (r: PersonRole, on: boolean) => {
    const next = on ? [...roles, r] : roles.filter((x) => x !== r);
    onChange({ kind: "person", roles: PERSON_ROLES.filter((x) => next.includes(x)) });
    // Unticking the last of "for myself" and "specialist" drops the features ticked under it, with their consent.
    if (!on && details && FEATURE_ROLES.includes(r) && !next.some((x) => FEATURE_ROLES.includes(x))) {
      details.onChange({ ...details.value, features: [], consent: false });
    }
  };

  const card = (r: PersonRole) => (
    <div key={r} className={styles.choice}>
      <input
        id={`${uid}-role-${r}`}
        type="checkbox"
        name="roles"
        value={r}
        checked={roles.includes(r)}
        disabled={org}
        aria-describedby={`${uid}-role-${r}-hint`}
        onChange={(e) => toggle(r, e.target.checked)}
      />
      <label htmlFor={`${uid}-role-${r}`} className={styles.choiceText}>
        {m.options[r].label}
        <span id={`${uid}-role-${r}-hint`} className={styles.choiceHint}>
          {m.options[r].hint}
        </span>
      </label>
    </div>
  );

  return (
    <fieldset
      className={styles.choiceGroup}
      aria-describedby={[`${uid}-roles-hint`, invalid && errorId ? errorId : null].filter(Boolean).join(" ")}
      aria-invalid={invalid || undefined}
    >
      <legend className={styles.legend}>{legend ?? (allowOrganization ? m.legend : m.settingsLegend)}</legend>
      <p id={`${uid}-roles-hint`} className={styles.hint}>
        {allowOrganization ? m.hint : m.settingsHint}
      </p>

      {flat ? PERSON_ROLES.map(card) : null}

      {flat ? null : MAIN_ROLES.map((r) => (
        <div key={r} className={styles.choiceItem}>
          {card(r)}
          {details && r === featuresUnder && r === "client" ? <FeaturesGroup uid={uid} m={m} details={details} /> : null}
          {details && r === featuresUnder && r === "specialist" ? (
            <details
              className={styles.featuresToggle}
              open={featuresOpen || details.consentInvalid === true}
              onToggle={(e) => setFeaturesOpen(e.currentTarget.open)}
            >
              <summary>
                {m.featuresToggle}
                {details.value.features.length > 0 ? ` (${m.selected}: ${details.value.features.length})` : ""}
              </summary>
              <FeaturesGroup uid={uid} m={m} details={details} />
            </details>
          ) : null}
        </div>
      ))}

      {flat ? null : (
        <details className={styles.moreRoles} open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
          <summary>{m.more}</summary>
          <div className={styles.choiceGroup}>{MORE_ROLES.map(card)}</div>
        </details>
      )}

      {allowOrganization ? (
        <div className={styles.choiceItem}>
          <div className={styles.choice}>
            <input
              id={`${uid}-org`}
              type="checkbox"
              name="accountKind"
              value="organization"
              checked={org}
              aria-describedby={`${uid}-org-hint`}
              onChange={(e) => {
                if (e.target.checked) {
                  lastRoles.current = roles;
                  onChange({ kind: "organization" });
                } else {
                  onChange({ kind: "person", roles: lastRoles.current });
                }
              }}
            />
            <label htmlFor={`${uid}-org`} className={styles.choiceText}>
              {m.organization.label}
              <span id={`${uid}-org-hint`} className={styles.choiceHint}>
                {m.organization.hint}
              </span>
            </label>
          </div>
          {org && details ? (
            <CheckGroup
              id={`${uid}-aud`}
              name="audiences"
              legend={m.audiences.legend}
              hint={m.audiences.hint}
              selectedLabel={m.selected}
              groups={details.groups}
              value={details.value.audiences}
              onChange={(audiences) => details.onChange({ ...details.value, audiences })}
            />
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}

/** One's own features under "for myself", optional; ticking any asks for the separate consent. */
function FeaturesGroup({ uid, m, details }: { uid: string; m: Messages["accountRoles"]; details: NonNullable<Props["details"]> }) {
  const d = details.value;
  return (
    <CheckGroup
      id={`${uid}-feat`}
      name="features"
      legend={m.features.legend}
      hint={m.features.hint}
      selectedLabel={m.selected}
      groups={details.groups}
      value={d.features}
      onChange={(features) => details.onChange({ ...d, features, consent: features.length > 0 && d.consent })}
    >
      {d.features.length > 0 ? (
        <div className={styles.consentInline}>
          <input
            id={`${uid}-feat-consent`}
            type="checkbox"
            name="featuresConsent"
            checked={d.consent}
            aria-invalid={details.consentInvalid || undefined}
            aria-describedby={[`${uid}-feat-consent-hint`, details.consentInvalid && details.consentErrorId ? details.consentErrorId : null].filter(Boolean).join(" ")}
            onChange={(e) => details.onChange({ ...d, consent: e.target.checked })}
          />
          <label htmlFor={`${uid}-feat-consent`} className={styles.choiceText}>
            {m.featuresConsent}
            <span id={`${uid}-feat-consent-hint`} className={styles.choiceHint}>
              {m.featuresConsentHint}
            </span>
          </label>
        </div>
      ) : null}
    </CheckGroup>
  );
}

/**
 * A group of optional checkboxes from the eight groups (one's own features, or who an organization works with), as
 * icon tiles like the profile badges. What is ticked is also shown above the tiles as a row of icons with names, so it
 * stays in view while scrolling the list. The icons are decorative; every tile has its visible name as the label.
 */
export function CheckGroup({
  id, name, legend, hint, selectedLabel, groups, value, onChange, children,
}: {
  id: string; name: string; legend: string; hint: string; selectedLabel: string; groups: GroupTexts; value: OrgAudience[];
  onChange: (next: OrgAudience[]) => void; children?: ReactNode;
}) {
  return (
    <fieldset className={styles.subGroup} aria-describedby={`${id}-hint`}>
      <legend className={styles.legend}>{legend}</legend>
      {value.length > 0 ? (
        <div className={styles.picked}>
          <p id={`${id}-picked`} className={styles.pickedLabel}>
            {selectedLabel}: {value.length}
          </p>
          <ul className={styles.pickedList} aria-labelledby={`${id}-picked`}>
            {value.map((g) => (
              <li key={g} className={styles.pickedItem}>
                <BadgeIcon slug={g} className={styles.pickedIcon} />
                <span>{groups[g].name}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p id={`${id}-hint`} className={styles.hint}>
        {hint}
      </p>
      <div className={b.grid}>
        {DETAIL_GROUPS.map((g) => (
          <label key={g} htmlFor={`${id}-${g}`} className={b.option}>
            <input
              id={`${id}-${g}`}
              type="checkbox"
              name={name}
              value={g}
              checked={value.includes(g)}
              aria-describedby={groups[g].hint ? `${id}-${g}-hint` : undefined}
              onChange={(e) => {
                const next = e.target.checked ? [...value, g] : value.filter((x) => x !== g);
                onChange(DETAIL_GROUPS.filter((x) => next.includes(x)));
              }}
            />
            <BadgeIcon slug={g} className={b.icon} />
            <span className={b.name}>{groups[g].name}</span>
            {groups[g].hint ? (
              <span id={`${id}-${g}-hint`} className={b.hint}>
                {groups[g].hint}
              </span>
            ) : null}
          </label>
        ))}
      </div>
      {children}
    </fieldset>
  );
}

/** A sign-up preselection (from a link or the default) without the roles no form offers. */
export function offeredChoice(choice: SignupChoice): SignupChoice {
  return choice.kind === "organization" ? choice : { kind: "person", roles: choice.roles.filter((r) => !HIDDEN_ROLES.includes(r)) };
}

/** Body fields the sign-up API expects for a choice. */
export function choicePayload(choice: SignupChoice): { accountKind: "organization" } | { roles: PersonRole[] } {
  return choice.kind === "organization" ? { accountKind: "organization" } : { roles: choice.roles };
}

/**
 * Moves focus to the first role checkbox inside `within` (the form), so a keyboard user lands on the group whose
 * error was just shown; the focus also scrolls it into view. The group is described by the error text.
 */
export function focusFirstRole(within: HTMLElement | null) {
  within?.querySelector<HTMLInputElement>('input[name="roles"]:not(:disabled)')?.focus();
}

/** Moves focus to the consent box of one's own features (shown while any is ticked). */
export function focusFeaturesConsent(within: HTMLElement | null) {
  within?.querySelector<HTMLInputElement>('input[name="featuresConsent"]')?.focus();
}

/** True when the form can be sent: an organization, or a person with at least one role the form offers. */
export function choiceComplete(choice: SignupChoice): boolean {
  return choice.kind === "organization" || choice.roles.some((r) => !HIDDEN_ROLES.includes(r));
}
