"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import type { Messages } from "@/lib/i18n";
import { FAMILY_GOALS, FAMILY_OPPORTUNITIES, PARENT_LOCALES, PARENT_RELATIONS, relationGender } from "@/lib/profile/parent";
import { CityOptions } from "./city-options";
import { GenderField, Section } from "./onboarding-form";
import { PhotoField } from "./photo-field";
import styles from "./auth.module.css";

export type ParentInitial = {
  firstName: string;
  lastName: string;
  city: string;
  district: string;
  contactPhone: string;
  contactEmail: string;
  showContactPhone: boolean;
  showContactEmail: boolean;
  /** "" until chosen. */
  relation: string;
  /** "male" | "female", "" until chosen. */
  gender: string;
  goals: string[];
  opportunities: string[];
  /** The interface language, "" when none is stored. */
  locale: string;
};

type Props = {
  lang: string;
  m: Messages["onboarding"];
  auth: Messages["auth"];
  cities: Record<string, string>;
  countries: Record<string, string>;
  /** Language names written in their own language. */
  localeLabels: Record<string, string>;
  initial: ParentInitial;
  mode: "onboarding" | "settings";
  /** The children editor (its own forms, so it sits outside this form; the save button below still submits this one). */
  childrenBlock?: ReactNode;
};

/**
 * The questionnaire of a parent or legal representative: personal details and contacts (each contact with its own
 * switch), the relation to the child, the family's goals and opportunities, and the children (one or more). Saved
 * through /api/profile/onboarding, which checks everything again and needs at least one child.
 */
export function ParentQuestionnaire({ lang, m, auth, cities, countries, localeLabels, initial, mode, childrenBlock }: Props) {
  const router = useRouter();
  const uid = useId();
  const q = m.parentQ;
  const formId = `${uid}-form`;
  const [relation, setRelation] = useState(initial.relation);
  const [gender, setGender] = useState(initial.gender);
  const [showPhone, setShowPhone] = useState(initial.showContactPhone);
  const [showEmail, setShowEmail] = useState(initial.showContactEmail);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [badField, setBadField] = useState<string | null>(null);

  function mark(formEl: HTMLFormElement, field: string) {
    const input = formEl.querySelector<HTMLElement>(`[name="${field}"]`);
    if (!input) return;
    const labelEl = input.id ? formEl.querySelector(`label[for="${input.id}"]`) : null;
    const group = input.closest("fieldset")?.querySelector("legend");
    const own = labelEl
      ? [...labelEl.childNodes]
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent)
          .join("")
          .trim()
      : "";
    setBadField(own || group?.textContent?.trim() || null);
    input.setAttribute("aria-invalid", "true");
    requestAnimationFrame(() => input.focus());
  }

  async function save(formEl: HTMLFormElement) {
    const f = new FormData(formEl);
    const goals = f.getAll("goals").map(String);
    formEl.querySelectorAll("[aria-invalid]").forEach((el) => el.removeAttribute("aria-invalid"));
    setError(null);
    setBadField(null);
    setSaved(false);
    if (goals.length === 0) {
      setError("goals_required");
      requestAnimationFrame(() => formEl.querySelector<HTMLInputElement>('[name="goals"]')?.focus());
      return;
    }
    const locale = String(f.get("locale") ?? "");
    const payload = {
      firstName: String(f.get("firstName") ?? ""),
      lastName: String(f.get("lastName") ?? ""),
      city: String(f.get("city") ?? ""),
      district: String(f.get("district") ?? ""),
      contactPhone: String(f.get("contactPhone") ?? ""),
      contactEmail: String(f.get("contactEmail") ?? ""),
      showContactPhone: showPhone,
      showContactEmail: showEmail,
      locale,
      relation,
      gender,
      goals,
      opportunities: f.getAll("opportunities").map(String),
    };
    setPending(true);
    try {
      const res = await fetch("/api/profile/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: { code?: string; field?: unknown };
      } | null;
      if (res.ok && data?.ok) {
        // The chosen language is the interface language: the next page opens in it.
        const next = locale || lang;
        if (mode === "onboarding") router.replace(`/${next}`);
        else if (next !== lang) router.replace(`/${next}/settings`);
        else setSaved(true);
        router.refresh();
        return;
      }
      const code = data?.error?.code ?? "server_error";
      if (code === "children_required") {
        requestAnimationFrame(() => document.getElementById(`${uid}-kids`)?.focus());
      }
      const field = typeof data?.error?.field === "string" && /^[A-Za-z]+$/.test(data.error.field) ? data.error.field : null;
      if (field) mark(formEl, field);
      setError(code);
    } catch {
      setError("network");
    } finally {
      setPending(false);
    }
  }

  const errorText =
    error === null
      ? null
      : error === "invalid_input" && badField
        ? m.fieldInvalid.replace("{field}", badField)
        : Object.hasOwn(q.errors, error)
          ? q.errors[error as keyof typeof q.errors]
          : Object.hasOwn(auth.errors, error)
            ? auth.errors[error as keyof typeof auth.errors]
            : auth.errors.server_error;
  const optionalNote = <span className={styles.optional}>({auth.nameOptional})</span>;

  return (
    <>
      <div aria-live="polite">
        {errorText ? <p className={styles.alert}>{errorText}</p> : null}
        {saved ? <p className={styles.notice}>{m.saved}</p> : null}
      </div>

      <form
        id={formId}
        className={styles.form}
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          void save(e.currentTarget);
        }}
      >
        <fieldset
          disabled={pending}
          style={{
            display: "grid",
            gap: 18,
            border: 0,
            padding: 0,
            margin: 0,
            minWidth: 0,
          }}
        >
          <Section id={`${uid}-s1`} title={q.sections.personal}>
            <div className={styles.twoCols}>
              <div className={styles.field}>
                <label htmlFor={`${uid}-fn`}>{m.firstName}</label>
                <input
                  id={`${uid}-fn`}
                  name="firstName"
                  className={styles.input}
                  defaultValue={initial.firstName}
                  maxLength={60}
                  autoComplete="given-name"
                  required
                />
              </div>
              <div className={styles.field}>
                <label htmlFor={`${uid}-ln`}>{m.lastName}</label>
                <input
                  id={`${uid}-ln`}
                  name="lastName"
                  className={styles.input}
                  defaultValue={initial.lastName}
                  maxLength={60}
                  autoComplete="family-name"
                  required
                />
              </div>
            </div>

            <PhotoField
              m={m.photo}
              profileId={null}
              initial="none"
              gender={gender === "male" || gender === "female" ? gender : relationGender(relation)}
              disabled
              hint={null}
            />

            <GenderField m={m.gender} value={gender} onChange={setGender} />

            <div className={styles.twoCols}>
              <div className={styles.field}>
                <label htmlFor={`${uid}-city`}>{m.city}</label>
                <select id={`${uid}-city`} name="city" className={styles.input} defaultValue={initial.city} required>
                  <option value="" disabled>
                    {m.selectCity}
                  </option>
                  <CityOptions cities={cities} countries={countries} />
                </select>
              </div>
              <div className={styles.field}>
                <label htmlFor={`${uid}-d`}>{q.district}</label>
                <input
                  id={`${uid}-d`}
                  name="district"
                  className={styles.input}
                  defaultValue={initial.district}
                  maxLength={100}
                  autoComplete="address-level3"
                  required
                />
              </div>
            </div>

            <fieldset className={styles.subGroup} aria-describedby={`${uid}-ch`}>
              <legend className={styles.legend}>{m.contacts.legend}</legend>
              <p id={`${uid}-ch`} className={styles.hint} style={{ marginTop: -6 }}>
                {q.contactsHint}
              </p>
              <div className={styles.field}>
                <label htmlFor={`${uid}-ph`}>{m.contacts.phone}</label>
                <input
                  id={`${uid}-ph`}
                  name="contactPhone"
                  type="tel"
                  inputMode="tel"
                  className={styles.input}
                  defaultValue={initial.contactPhone}
                  maxLength={40}
                  autoComplete="tel"
                  placeholder="+998 90 123 45 67"
                  aria-describedby={`${uid}-phh`}
                  required
                />
                <p id={`${uid}-phh`} className={styles.hint}>
                  {m.contacts.phoneHint}
                </p>
                <label className={styles.checkLine}>
                  <input type="checkbox" checked={showPhone} onChange={(e) => setShowPhone(e.target.checked)} />
                  <span>{q.showPhone}</span>
                </label>
              </div>
              <div className={styles.field}>
                <label htmlFor={`${uid}-em`}>{q.email}</label>
                <input
                  id={`${uid}-em`}
                  name="contactEmail"
                  type="email"
                  className={styles.input}
                  defaultValue={initial.contactEmail}
                  maxLength={254}
                  autoComplete="email"
                  required
                />
                <label className={styles.checkLine}>
                  <input type="checkbox" checked={showEmail} onChange={(e) => setShowEmail(e.target.checked)} />
                  <span>{q.showEmail}</span>
                </label>
              </div>
            </fieldset>

            <div className={styles.field}>
              <label htmlFor={`${uid}-lang`}>{q.locale}</label>
              <select
                id={`${uid}-lang`}
                name="locale"
                className={styles.input}
                defaultValue={initial.locale || lang}
                required
                aria-describedby={`${uid}-langh`}
              >
                {PARENT_LOCALES.map((l) => (
                  <option key={l} value={l} lang={l}>
                    {localeLabels[l] ?? l}
                  </option>
                ))}
              </select>
              <p id={`${uid}-langh`} className={styles.hint}>
                {q.localeHint}
              </p>
            </div>
          </Section>

          <Section id={`${uid}-s2`} title={q.sections.role}>
            <fieldset className={styles.field} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              <legend className={styles.legend}>{q.relationLegend}</legend>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                  gap: 8,
                }}
              >
                {PARENT_RELATIONS.map((r) => (
                  <label key={r} className={styles.checkLine}>
                    <input type="radio" name="relation" value={r} checked={relation === r} onChange={() => setRelation(r)} required />
                    <span>{q.relations[r]}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </Section>

          <Section id={`${uid}-s3`} title={q.sections.goals} intro={q.goalsHint}>
            <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              <legend className={styles.visuallyHidden}>{q.sections.goals}</legend>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
                  gap: 8,
                }}
              >
                {FAMILY_GOALS.map((g) => (
                  <label key={g} className={styles.checkLine}>
                    <input type="checkbox" name="goals" value={g} defaultChecked={initial.goals.includes(g)} />
                    <span>{q.goals[g]}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </Section>

          <Section id={`${uid}-s4`} title={q.sections.opportunities} intro={q.opportunitiesHint}>
            <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              <legend className={styles.visuallyHidden}>
                {q.sections.opportunities} {optionalNote}
              </legend>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
                  gap: 8,
                }}
              >
                {FAMILY_OPPORTUNITIES.map((o) => (
                  <label key={o} className={styles.checkLine}>
                    <input type="checkbox" name="opportunities" value={o} defaultChecked={initial.opportunities.includes(o)} />
                    <span>{q.opportunities[o]}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </Section>
        </fieldset>
      </form>

      {childrenBlock ? (
        <section className={styles.formSection} aria-labelledby={`${uid}-kids`} style={{ marginTop: 18 }}>
          <h2 id={`${uid}-kids`} className={styles.sectionTitle} tabIndex={-1}>
            {q.sections.children}
          </h2>
          <p className={styles.sectionIntro}>{q.childrenIntro}</p>
          {childrenBlock}
        </section>
      ) : null}

      <div className={styles.actionsRow} style={{ marginTop: 18 }}>
        <button type="submit" form={formId} className={styles.submit} disabled={pending}>
          {pending ? m.saving : m.save}
        </button>
        {mode === "onboarding" ? (
          <a className={styles.forgot} style={{ justifySelf: "center" }} href={`/${lang}`}>
            {m.later}
          </a>
        ) : null}
      </div>
    </>
  );
}
