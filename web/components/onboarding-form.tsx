"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { PersonRole } from "@/lib/auth/roles";
import type { Messages } from "@/lib/i18n";
import type { OrgAudience } from "@/lib/profile/audiences";
import type { Badges } from "@/lib/profile/badges";
import { BadgesFields, badgesBody, badgesSensitive, badgesValue, type BadgesValue } from "./badges-editor";
import { PhotoField, type PhotoState } from "./photo-field";
import { CheckGroup, RolePicker, focusFirstRole } from "./role-picker";
import { clearPendingDetails, usePendingDetails } from "./signup-details";
import { ResendVerification } from "./resend-verification";
import styles from "./auth.module.css";
import { CityOptions } from "./city-options";
import { UploadPrepareContext } from "./upload-prepare";

export type OnboardingInitial = {
  city: string;
  displayName: string;
  orgName: string;
  orgType: string;
  /** Who the organization works with. */
  audiences: OrgAudience[];
  category: string;
  formats: string[];
  priceFrom: string;
  priceTo: string;
  experienceYears: string;
  ageMin: string;
  ageMax: string;
  headline: string;
  bio: string;
  education: string;
  workplace: string;
  qualification: string;
  firstName: string;
  lastName: string;
  birthYear: string;
  showBirthYear: boolean;
  /** "male", "female" or "" (not given yet). */
  gender: string;
  contactPhone: string;
  contactTelegram: string;
  contactEmail: string;
  showContactPhone: boolean;
  showContactTelegram: boolean;
  showContactEmail: boolean;
  skills: string;
  interests: string;
  /** The own profile photo: none, shown (approved by a moderator) or waiting for review. */
  photo: PhotoState;
  /** Id of the saved specialist profile; absent before the first save. */
  profileId?: string;
};

/**
 * none: everything editable (draft, more documents needed). partial: in review or confirmed, so what the check is
 * based on (name, specialization, experience, education, workplace, qualification) stays as reviewed (the server
 * ignores changes to them). full: rejected or blocked, nothing can be changed here.
 */
export type ProfileLock = "none" | "partial" | "full";

/**
 * The parts of the specialist questionnaire that settings keep in their own sections: the person's roles and the
 * accessibility block (features, ways of communicating, conditions). Sent with the questionnaire, saved with it.
 */
export type QuestionnaireExtras = {
  roles: PersonRole[];
  roleTexts: Messages["accountRoles"];
  rolesErrors: Messages["rolesSettings"]["errors"];
  badges: Badges;
  badgesConsentAt: string | null;
  badgesM: Messages["badges"];
};

type Props = {
  role: "parent" | "individual" | "specialist" | "organization";
  lang: string;
  m: Messages["onboarding"];
  auth: Messages["auth"];
  cities: Record<string, string>;
  countries: Record<string, string>;
  categories: { slug: string; name: string }[];
  initial: OnboardingInitial;
  lock: ProfileLock;
  /** onboarding: first fill-in, then continue to the next page. settings: save in place and stay. */
  mode: "onboarding" | "settings";
  /** E-mail not confirmed yet: saving an organization (and later sending a specialist profile for review) is refused. */
  needsVerification: boolean;
  /** Names of the groups an organization can work with. */
  groups: Messages["badges"]["options"]["features"];
  /**
   * A new organization account with nothing chosen yet: what was ticked on the sign-up form in this browser is offered
   * here (components/signup-details.ts) and sent with the questionnaire.
   */
  offerPending?: boolean;
  /** Specialist questionnaire on the onboarding page: roles and accessibility are part of it. */
  extras?: QuestionnaireExtras;
  /** Diplomas and certificates (list and upload, rendered by the page), shown in the professional section. */
  documents?: ReactNode;
};

const intOrEmpty = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  return s === "" ? undefined : Number(s);
};

const area = { minHeight: 96, padding: 14, resize: "vertical" } as const;

export function Section({ id, title, intro, children }: { id: string; title: string; intro?: string; children: ReactNode }) {
  return (
    <section className={styles.formSection} aria-labelledby={id}>
      <h2 id={id} className={styles.sectionTitle}>
        {title}
      </h2>
      {intro ? <p className={styles.sectionIntro}>{intro}</p> : null}
      {children}
    </section>
  );
}

/** Gender of a person profile, М / Ж: picks the figure shown in place of a photo. Required wherever it is shown. */
export function GenderField({ m, value, onChange, disabled }: { m: Messages["onboarding"]["gender"]; value: string; onChange: (g: "male" | "female") => void; disabled?: boolean }) {
  return (
    <fieldset className={styles.field} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <legend className={styles.legend}>{m.legend}</legend>
      <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
        {(["male", "female"] as const).map((g) => (
          <label key={g} className={styles.checkLine}>
            {/* The visible letter is short; the accessible name says the whole word. */}
            <input type="radio" name="gender" value={g} checked={value === g} onChange={() => onChange(g)} required disabled={disabled} aria-label={m[g]} />
            <span aria-hidden="true">{m.short[g]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function OnboardingForm({ role, lang, m, auth, cities, countries, categories, initial, lock, mode, needsVerification, groups, offerPending, extras, documents }: Props) {
  const router = useRouter();
  const uid = useId();
  const [formats, setFormats] = useState<string[]>(initial.formats.length ? initial.formats : ["online"]);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Label of the field the server found invalid, named in the error message. */
  const [badField, setBadField] = useState<string | null>(null);
  const partial = lock === "partial";
  const pendingDetails = usePendingDetails();
  const [audiences, setAudiences] = useState<OrgAudience[] | null>(null);
  const shownAudiences = audiences ?? (offerPending && initial.audiences.length === 0 ? pendingDetails.audiences : initial.audiences);
  const [roles, setRoles] = useState<PersonRole[]>(extras?.roles ?? []);
  const [badges, setBadgesValue] = useState<BadgesValue | null>(extras ? badgesValue(extras.badges) : null);
  // Sent only once changed here: details ticked at sign-up may still be saved in the background after this page loads.
  const [badgesTouched, setBadgesTouched] = useState(false);
  const setBadges = (next: BadgesValue) => {
    setBadgesValue(next);
    setBadgesTouched(true);
  };
  const rolesChanged = extras ? [...roles].sort().join() !== [...extras.roles].sort().join() : false;
  const hadConsent = extras ? extras.badges.features.length + extras.badges.communication.length > 0 || extras.badges.conditions !== "" : false;
  const [accessOpen, setAccessOpen] = useState(hadConsent);
  const [showYear, setShowYear] = useState(initial.showBirthYear);
  const [showContacts, setShowContacts] = useState({ phone: initial.showContactPhone, telegram: initial.showContactTelegram, email: initial.showContactEmail });
  const showToggle = (key: keyof typeof showContacts, label: string) => (
    <label className={styles.checkLine}>
      <input type="checkbox" checked={showContacts[key]} onChange={(e) => setShowContacts((c) => ({ ...c, [key]: e.target.checked }))} />
      <span>{label}</span>
    </label>
  );
  const specialist = role === "specialist";
  const birthYearMax = new Date().getFullYear() - 16;
  const [gender, setGender] = useState<"male" | "female" | "">(initial.gender === "male" || initial.gender === "female" ? initial.gender : "");

  const formRef = useRef<HTMLFormElement>(null);
  // Set once a first draft is saved here, so later uploads on the same page do not save it again.
  const draftSaved = useRef(false);

  /**
   * `toDocuments`: after saving, continue to the documents page (where the questionnaire is sent for review).
   * Resolves to whether it was saved.
   */
  async function save(formEl: HTMLFormElement, toDocuments: boolean): Promise<boolean> {
    const form = new FormData(formEl);
    const payload: Record<string, unknown> = { city: String(form.get("city") ?? "") };
    if (role === "individual") payload.gender = gender || null;
    if (role === "organization") {
      payload.name = String(form.get("name") ?? "");
      payload.orgType = String(form.get("orgType") ?? "");
      payload.audiences = shownAudiences;
    }
    if (specialist) {
      if (extras && rolesChanged && roles.length === 0) {
        setError("roles_required");
        focusFirstRole(formEl);
        return false;
      }
      if (badges && badgesTouched && badgesSensitive(badges) && !badges.consent) {
        setError("consent_required");
        setAccessOpen(true);
        requestAnimationFrame(() => formEl.querySelector<HTMLInputElement>("[data-badges-consent]")?.focus());
        return false;
      }
      Object.assign(payload, {
        // Reviewed fields are shown read-only while in review / confirmed; the stored values are sent back.
        firstName: partial ? initial.firstName : String(form.get("firstName") ?? ""),
        lastName: partial ? initial.lastName : String(form.get("lastName") ?? ""),
        category: partial ? initial.category : String(form.get("category") ?? ""),
        experienceYears: partial ? Number(initial.experienceYears) : intOrEmpty(form.get("experienceYears")),
        birthYear: intOrEmpty(form.get("birthYear")) ?? null,
        showBirthYear: showYear,
        gender: gender || null,
        contactPhone: String(form.get("contactPhone") ?? ""),
        contactTelegram: String(form.get("contactTelegram") ?? ""),
        contactEmail: String(form.get("contactEmail") ?? ""),
        showContactPhone: showContacts.phone,
        showContactTelegram: showContacts.telegram,
        showContactEmail: showContacts.email,
        formats,
        priceFrom: intOrEmpty(form.get("priceFrom")),
        priceTo: intOrEmpty(form.get("priceTo")),
        ageMin: intOrEmpty(form.get("ageMin")),
        ageMax: intOrEmpty(form.get("ageMax")),
        headline: String(form.get("headline") ?? ""),
        bio: String(form.get("bio") ?? ""),
        skills: String(form.get("skills") ?? ""),
        interests: String(form.get("interests") ?? ""),
        education: partial ? initial.education : String(form.get("education") ?? ""),
        workplace: partial ? initial.workplace : String(form.get("workplace") ?? ""),
        qualification: partial ? initial.qualification : String(form.get("qualification") ?? ""),
        ...(rolesChanged ? { roles } : {}),
        ...(badges && badgesTouched ? { badges: badgesBody(badges, "specialist") } : {}),
      });
    }
    setPending(true);
    setError(null);
    setBadField(null);
    formEl.querySelectorAll("[aria-invalid]").forEach((el) => el.removeAttribute("aria-invalid"));
    setSaved(false);
    try {
      const res = await fetch("/api/profile/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: string; field?: unknown } } | null;
      if (res.ok && data?.ok) {
        if (role === "organization") clearPendingDetails();
        if (toDocuments) {
          router.push(`/${lang}/verification`);
        } else if (mode === "settings" || (specialist && !initial.profileId)) {
          // A first draft stays on the page: the photo can be added once the profile exists.
          setSaved(true);
        } else {
          router.replace(role === "parent" || role === "individual" ? `/${lang}` : `/${lang}/account`);
        }
        router.refresh();
        return true;
      }
      const field = typeof data?.error?.field === "string" ? data.error.field : null;
      const input = field && /^[A-Za-z]+$/.test(field) ? formEl.querySelector<HTMLElement>(`[name="${field}"]`) : null;
      if (input) {
        // The label's own text, without marks such as "(optional)".
        const labelEl = input.id ? formEl.querySelector(`label[for="${input.id}"]`) : null;
        const label = labelEl
          ? [...labelEl.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join("").trim()
          : null;
        setBadField(label || null);
        input.setAttribute("aria-invalid", "true");
        requestAnimationFrame(() => input.focus());
      }
      setError(data?.error?.code ?? "server_error");
    } catch {
      setError("network");
    } finally {
      setPending(false);
    }
    return false;
  }

  // A diploma can be sent before the first save: the upload saves the questionnaire as a draft first. The form's
  // required fields are checked by the browser, then by the server, which names the field to fix.
  async function prepareUpload() {
    const formEl = formRef.current;
    if (!formEl || draftSaved.current) return true;
    if (!formEl.reportValidity()) return false;
    const done = await save(formEl, false);
    if (done) draftSaved.current = true;
    return done;
  }
  const needsDraft = specialist && !initial.profileId;

  // Own keys only: "constructor" or "toString" must not count as known error codes.
  // Only the role-specific codes come from the roles texts; a generic code keeps the general text.
  const r = extras?.rolesErrors;
  const errors: Record<string, string> = {
    ...auth.errors,
    ...(r ? { roles_required: r.roles_required, open_requests: r.open_requests, open_client_requests: r.open_client_requests, open_child_requests: r.open_child_requests } : {}),
    ...(extras ? { consent_required: extras.badgesM.consentRequired } : {}),
  };
  const errorText =
    error === "invalid_input" && badField
      ? m.fieldInvalid.replace("{field}", badField)
      : error ? (Object.hasOwn(errors, error) ? errors[error] : auth.errors.server_error) : null;
  const toggleFormat = (f: string) => setFormats((cur) => (cur.includes(f) ? cur.filter((x) => x !== f) : [...cur, f]));

  const cityField = (
    <div className={styles.field}>
      <label htmlFor={`${uid}-city`}>{m.city}</label>
      <select id={`${uid}-city`} name="city" className={styles.input} defaultValue={initial.city} required>
        <option value="" disabled>
          {m.selectCity}
        </option>
        <CityOptions cities={cities} countries={countries} />
      </select>
    </div>
  );
  const optional = <span className={styles.optional}>({auth.nameOptional})</span>;

  return (
    <>
      <div aria-live="polite">
        {errorText ? <p className={styles.alert}>{errorText}</p> : null}
        {saved ? <p className={styles.notice}>{m.saved}</p> : null}
        {lock === "full" ? <p className={styles.notice}>{m.locked}</p> : null}
        {partial ? <p className={styles.notice}>{m.lockedPartial}</p> : null}
      </div>
      {needsVerification && lock === "none" ? (
        <div className={styles.notice} id={`${uid}-verify`}>
          <p style={{ margin: "0 0 8px" }}>{role === "organization" ? m.verifyFirstOrg : m.verifyFirstSpec}</p>
          <ResendVerification lang={lang} label={m.resend} doneLabel={m.resent} errorLabel={auth.errors.rate_limited} compact />
        </div>
      ) : null}

      <form
        ref={formRef}
        className={styles.form}
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          void save(e.currentTarget, false);
        }}
      >
        <fieldset disabled={lock === "full" || pending} style={{ display: "grid", gap: 18, border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          {role === "organization" ? (
            <>
              <div className={styles.field}>
                <label htmlFor={`${uid}-name`}>{m.orgName}</label>
                <input id={`${uid}-name`} name="name" className={styles.input} defaultValue={initial.orgName} maxLength={160} required />
              </div>
              <div className={styles.field}>
                <label htmlFor={`${uid}-type`}>{m.orgType}</label>
                <select id={`${uid}-type`} name="orgType" className={styles.input} defaultValue={initial.orgType || "school"} required>
                  {Object.entries(m.orgTypes).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <CheckGroup
                id={`${uid}-aud`}
                name="audiences"
                legend={m.audiences.legend}
                hint={m.audiences.hint}
                selectedLabel={m.audiences.selected}
                groups={groups}
                value={shownAudiences}
                onChange={setAudiences}
              />
            </>
          ) : null}

          {specialist ? null : cityField}

          {role === "individual" ? <GenderField m={m.gender} value={gender} onChange={setGender} /> : null}

          {specialist ? (
            <>
              <Section id={`${uid}-s1`} title={m.sections.personal}>
                <div className={styles.twoCols}>
                  <div className={styles.field}>
                    <label htmlFor={`${uid}-fn`}>{m.firstName}</label>
                    <input id={`${uid}-fn`} name="firstName" className={styles.input} defaultValue={initial.firstName} maxLength={60} autoComplete="given-name" disabled={partial} required aria-describedby={`${uid}-nh`} />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`${uid}-ln`}>{m.lastName}</label>
                    <input id={`${uid}-ln`} name="lastName" className={styles.input} defaultValue={initial.lastName} maxLength={60} autoComplete="family-name" disabled={partial} required={!partial} aria-describedby={`${uid}-nh`} />
                  </div>
                </div>
                <p id={`${uid}-nh`} className={styles.hint} style={{ marginTop: -8 }}>
                  {m.namesHint}
                </p>

                <PhotoField m={m.photo} profileId={initial.profileId ?? null} initial={initial.photo} gender={gender || null} disabled={lock === "full"} />

                <div className={styles.field}>
                  <label htmlFor={`${uid}-by`}>{m.birthYear}</label>
                  <input
                    id={`${uid}-by`}
                    name="birthYear"
                    type="number"
                    inputMode="numeric"
                    min={1920}
                    max={birthYearMax}
                    className={styles.input}
                    defaultValue={initial.birthYear}
                    autoComplete="bday-year"
                    required
                    style={{ maxWidth: 200 }}
                  />
                  <label className={styles.checkLine}>
                    <input type="checkbox" checked={showYear} onChange={(e) => setShowYear(e.target.checked)} />
                    <span>{m.showBirthYear}</span>
                  </label>
                </div>

                <GenderField m={m.gender} value={gender} onChange={setGender} />

                {cityField}

                <fieldset className={styles.subGroup} aria-describedby={`${uid}-ch`}>
                  <legend className={styles.legend}>{m.contacts.legend}</legend>
                  <p id={`${uid}-ch`} className={styles.hint} style={{ marginTop: -6 }}>
                    {m.contacts.hint}
                  </p>
                  <div className={styles.field}>
                    <label htmlFor={`${uid}-ph`}>{m.contacts.phone}</label>
                    <input id={`${uid}-ph`} name="contactPhone" type="tel" inputMode="tel" className={styles.input} defaultValue={initial.contactPhone} maxLength={40} autoComplete="tel" placeholder="+998 90 123 45 67" aria-describedby={`${uid}-phh`} required />
                    <p id={`${uid}-phh`} className={styles.hint}>
                      {m.contacts.phoneHint}
                    </p>
                    {showToggle("phone", m.contacts.showPhone)}
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`${uid}-tg`}>
                      {m.contacts.telegram} {optional}
                    </label>
                    <input id={`${uid}-tg`} name="contactTelegram" className={styles.input} defaultValue={initial.contactTelegram ? `@${initial.contactTelegram}` : ""} maxLength={80} autoCapitalize="none" spellCheck={false} placeholder="@username" aria-describedby={`${uid}-tgh`} />
                    <p id={`${uid}-tgh`} className={styles.hint}>
                      {m.contacts.telegramHint}
                    </p>
                    {showToggle("telegram", m.contacts.showTelegram)}
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`${uid}-em`}>
                      {m.contacts.email} {optional}
                    </label>
                    <input id={`${uid}-em`} name="contactEmail" type="email" className={styles.input} defaultValue={initial.contactEmail} maxLength={254} autoComplete="email" />
                    {showToggle("email", m.contacts.showEmail)}
                  </div>
                </fieldset>
              </Section>

              {extras ? (
                <Section id={`${uid}-s2`} title={m.sections.roles}>
                  <RolePicker m={extras.roleTexts} value={{ kind: "person", roles }} onChange={(next) => next.kind === "person" && setRoles(next.roles)} allowOrganization={false} flat invalid={error === "roles_required"} />
                </Section>
              ) : null}

              <Section id={`${uid}-s3`} title={m.sections.professional}>
                <div className={styles.field}>
                  <label htmlFor={`${uid}-cat`}>{m.category}</label>
                  <select id={`${uid}-cat`} name="category" className={styles.input} defaultValue={initial.category} disabled={partial} required>
                    <option value="" disabled>
                      {m.selectCategory}
                    </option>
                    {categories.map((c) => (
                      <option key={c.slug} value={c.slug}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className={styles.field}>
                  <label htmlFor={`${uid}-edu`}>{m.education}</label>
                  <textarea id={`${uid}-edu`} name="education" className={styles.input} style={area} defaultValue={initial.education} maxLength={500} disabled={partial} aria-describedby={`${uid}-eduh`} />
                  <p id={`${uid}-eduh`} className={styles.hint}>
                    {m.educationHint}
                  </p>
                </div>

                <div className={styles.field}>
                  <label htmlFor={`${uid}-qual`}>{m.qualification}</label>
                  <textarea id={`${uid}-qual`} name="qualification" className={styles.input} style={{ ...area, minHeight: 120 }} defaultValue={initial.qualification} maxLength={1000} disabled={partial} aria-describedby={`${uid}-qualh`} />
                  <p id={`${uid}-qualh`} className={styles.hint}>
                    {m.qualificationHint}
                  </p>
                </div>

                <div className={styles.subGroup} role="group" aria-labelledby={`${uid}-docs`}>
                  <h3 id={`${uid}-docs`} className={styles.legend} style={{ margin: 0 }}>
                    {m.documents.title}
                  </h3>
                  <p className={styles.hint} style={{ marginTop: -8 }}>
                    {m.documents.hint} {initial.profileId ? null : m.documents.saveFirst}
                  </p>
                  <UploadPrepareContext.Provider value={needsDraft ? prepareUpload : null}>{documents}</UploadPrepareContext.Provider>
                </div>

                <div className={styles.field}>
                  <label htmlFor={`${uid}-sk`}>
                    {m.skills} {optional}
                  </label>
                  <textarea id={`${uid}-sk`} name="skills" className={styles.input} style={area} defaultValue={initial.skills} maxLength={1000} aria-describedby={`${uid}-skh`} />
                  <p id={`${uid}-skh`} className={styles.hint}>
                    {m.skillsHint}
                  </p>
                </div>

                <div className={styles.field}>
                  <label htmlFor={`${uid}-exp`}>{m.experience}</label>
                  <input id={`${uid}-exp`} name="experienceYears" type="number" inputMode="numeric" min={0} max={70} className={styles.input} defaultValue={initial.experienceYears || "0"} disabled={partial} required />
                </div>

                <div className={styles.field}>
                  <label htmlFor={`${uid}-wp`}>{m.workplace}</label>
                  <input id={`${uid}-wp`} name="workplace" className={styles.input} defaultValue={initial.workplace} maxLength={200} disabled={partial} />
                </div>

                <div className={styles.field}>
                  <label htmlFor={`${uid}-int`}>
                    {m.interests} {optional}
                  </label>
                  <textarea id={`${uid}-int`} name="interests" className={styles.input} style={area} defaultValue={initial.interests} maxLength={500} aria-describedby={`${uid}-inth`} />
                  <p id={`${uid}-inth`} className={styles.hint}>
                    {m.interestsHint}
                  </p>
                </div>

                <fieldset className={styles.formats}>
                  <legend className={styles.legend}>{m.formats}</legend>
                  {(["online", "offline"] as const).map((f) => (
                    <label key={f} className={styles.formatOption}>
                      <input type="checkbox" checked={formats.includes(f)} onChange={() => toggleFormat(f)} />
                      <span>{m[f]}</span>
                    </label>
                  ))}
                </fieldset>

                <div className={styles.twoCols}>
                  <div className={styles.field}>
                    <label htmlFor={`${uid}-pf`}>{m.priceFrom}</label>
                    <input id={`${uid}-pf`} name="priceFrom" type="number" inputMode="numeric" min={0} step={10000} className={styles.input} defaultValue={initial.priceFrom} required />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`${uid}-pt`}>{m.priceTo}</label>
                    <input id={`${uid}-pt`} name="priceTo" type="number" inputMode="numeric" min={0} step={10000} className={styles.input} defaultValue={initial.priceTo} required />
                  </div>
                </div>

                <div className={styles.twoCols}>
                  <div className={styles.field}>
                    <label htmlFor={`${uid}-am`}>{m.ageMin}</label>
                    <input id={`${uid}-am`} name="ageMin" type="number" inputMode="numeric" min={0} max={18} className={styles.input} defaultValue={initial.ageMin || "0"} required />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`${uid}-aM`}>{m.ageMax}</label>
                    <input id={`${uid}-aM`} name="ageMax" type="number" inputMode="numeric" min={0} max={18} className={styles.input} defaultValue={initial.ageMax || "18"} required />
                  </div>
                </div>

                <p className={styles.hint}>
                  {m.servicesNote}{" "}
                  {initial.profileId ? (
                    <a href={`/${lang}/settings#set-services`} className={styles.forgot}>
                      {m.servicesLink}
                    </a>
                  ) : null}
                </p>

                <div className={styles.field}>
                  <label htmlFor={`${uid}-hl`}>{m.headline}</label>
                  <textarea id={`${uid}-hl`} name="headline" className={styles.input} style={area} defaultValue={initial.headline} maxLength={200} aria-describedby={`${uid}-hlh`} />
                  <p id={`${uid}-hlh`} className={styles.hint}>
                    {m.headlineHint}
                  </p>
                </div>

                <div className={styles.field}>
                  <label htmlFor={`${uid}-bio`}>
                    {m.bio} {optional}
                  </label>
                  <textarea id={`${uid}-bio`} name="bio" className={styles.input} style={{ ...area, minHeight: 160 }} defaultValue={initial.bio} maxLength={2000} aria-describedby={`${uid}-bioh`} />
                  <p id={`${uid}-bioh`} className={styles.hint}>
                    {m.bioHint}
                  </p>
                </div>
              </Section>

              {extras && badges ? (
                <Section id={`${uid}-s4`} title={m.sections.access} intro={m.accessIntro}>
                  <details className={styles.moreRoles} open={accessOpen} onToggle={(e) => setAccessOpen(e.currentTarget.open)}>
                    <summary>{m.accessToggle}</summary>
                    <div style={{ display: "grid", gap: 16 }}>
                      <BadgesFields
                        m={extras.badgesM}
                        mode="specialist"
                        value={badges}
                        onChange={setBadges}
                        hadConsent={hadConsent}
                        consentAt={extras.badgesConsentAt}
                        consentInvalid={error === "consent_required"}
                      />
                    </div>
                  </details>
                </Section>
              ) : null}
            </>
          ) : null}

          <div className={styles.actionsRow}>
            {specialist && partial ? (
              <button type="submit" className={styles.submit}>
                {pending ? m.saving : m.save}
              </button>
            ) : specialist ? (
              <>
                <button
                  type="button"
                  className={styles.submit}
                  onClick={(e) => {
                    const f = e.currentTarget.form!;
                    if (!f.reportValidity() || formats.length === 0) return;
                    void save(f, true);
                  }}
                >
                  {pending ? m.saving : m.toDocuments}
                </button>
                <button type="submit" className={styles.secondaryBtn}>
                  {m.saveDraft}
                </button>
              </>
            ) : (
              <button
                type="submit"
                className={styles.submit}
                disabled={role === "organization" && needsVerification}
                aria-describedby={role === "organization" && needsVerification ? `${uid}-verify` : undefined}
              >
                {pending ? m.saving : m.save}
              </button>
            )}
            {mode === "onboarding" ? (
              <a className={styles.forgot} style={{ justifySelf: "center" }} href={role === "parent" || role === "individual" ? `/${lang}` : `/${lang}/account`}>
                {m.later}
              </a>
            ) : null}
          </div>
        </fieldset>
      </form>
    </>
  );
}
