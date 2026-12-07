"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Availability } from "@/lib/cabinet/availability";
import type { Messages } from "@/lib/i18n";
import type { OrgAudience } from "@/lib/profile/audiences";
import { CheckGroup } from "./role-picker";
import { AvailabilitySummary } from "./availability-editor";
import styles from "./requests.module.css";
import v from "./verification.module.css";
import { CityOptions } from "./city-options";

export type Errors = Record<string, string> & { server_error: string };

async function send(method: "POST" | "DELETE", url: string, body?: unknown): Promise<{ ok: true } | { ok: false; code: string }> {
  try {
    const res = await fetch(url, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: string } } | null;
    return res.ok && data?.ok ? { ok: true } : { ok: false, code: data?.error?.code ?? "server_error" };
  } catch {
    return { ok: false, code: "network" };
  }
}

const errText = (errors: Errors, code: string | null) => (code ? (Object.hasOwn(errors, code) ? errors[code] : errors.server_error) : null);
const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

/** Live region for an action's result: an error (alert) or a confirmation (status). */
export function Feedback({ error, done, errors }: { error: string | null; done: string | null; errors: Errors }) {
  const e = errText(errors, error);
  return (
    <div aria-live="polite">
      {e ? (
        <p className={styles.error}>
          {e}
        </p>
      ) : null}
      {done ? (
        <p className={v.ok}>
          {done}
        </p>
      ) : null}
    </div>
  );
}

export function useAction() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  async function run(method: "POST" | "DELETE", url: string, body: unknown, success: string, after?: () => void) {
    setPending(true);
    setError(null);
    setDone(null);
    const r = await send(method, url, body);
    setPending(false);
    if (r.ok) {
      setDone(success);
      after?.();
      router.refresh();
    } else setError(r.code);
    return r.ok;
  }
  return { pending, error, done, run, setError };
}

// ---------- Specialist services ----------

export type ServiceValue = { id: string; title: string; description: string; format: "online" | "offline" | "any"; price: number; durationMinutes: number | null };
type SM = Messages["services"];

function ServiceFields({ m, initial }: { m: SM; initial?: ServiceValue }) {
  const uid = useId();
  return (
    <>
      <div className={v.field}>
        <label htmlFor={`${uid}-t`}>{m.fields.title}</label>
        <input id={`${uid}-t`} name="title" className={v.input} defaultValue={initial?.title} maxLength={120} required />
      </div>
      <div className={v.field}>
        <label htmlFor={`${uid}-d`}>{m.fields.description}</label>
        <textarea id={`${uid}-d`} name="description" className={styles.textarea} rows={3} defaultValue={initial?.description} maxLength={1000} />
      </div>
      <div className={v.filters} style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
        <div className={v.field}>
          <label htmlFor={`${uid}-f`}>{m.fields.format}</label>
          <select id={`${uid}-f`} name="format" className={v.input} defaultValue={initial?.format ?? "online"}>
            {(["online", "offline", "any"] as const).map((f) => (
              <option key={f} value={f}>
                {m.formats[f]}
              </option>
            ))}
          </select>
        </div>
        <div className={v.field}>
          <label htmlFor={`${uid}-p`}>{m.fields.price}</label>
          <input id={`${uid}-p`} name="price" type="number" inputMode="numeric" min={0} step={1000} className={v.input} defaultValue={initial?.price} required />
        </div>
        <div className={v.field}>
          <label htmlFor={`${uid}-m`}>{m.fields.duration}</label>
          <input id={`${uid}-m`} name="durationMinutes" type="number" inputMode="numeric" min={10} max={480} className={v.input} defaultValue={initial?.durationMinutes ?? ""} aria-describedby={`${uid}-mh`} />
          <p id={`${uid}-mh`} className={v.hint}>
            {m.fields.durationHint}
          </p>
        </div>
      </div>
    </>
  );
}

function serviceBody(form: HTMLFormElement) {
  const f = new FormData(form);
  const duration = String(f.get("durationMinutes") ?? "").trim();
  return {
    title: String(f.get("title") ?? ""),
    description: String(f.get("description") ?? ""),
    format: String(f.get("format") ?? ""),
    price: Number(f.get("price") ?? 0),
    durationMinutes: duration === "" ? null : Number(duration),
  };
}

function ServiceItem({ m, s, priceText }: { m: SM; s: ServiceValue; priceText: string }) {
  const [editing, setEditing] = useState(false);
  const a = useAction();
  if (editing) {
    return (
      <li className={styles.item}>
        <form
          className={v.upload}
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            void a.run("POST", `/api/profile/services/${s.id}`, serviceBody(e.currentTarget), m.saved, () => setEditing(false));
          }}
        >
          <Feedback error={a.error} done={null} errors={m.errors} />
          <ServiceFields m={m} initial={s} />
          <div className={styles.buttons}>
            <button type="submit" className={styles.primary} disabled={a.pending}>
              {m.save}
            </button>
            <button type="button" className={styles.secondary} onClick={() => setEditing(false)}>
              {m.cancel}
            </button>
          </div>
        </form>
      </li>
    );
  }
  return (
    <li className={styles.item}>
      <div className={styles.head}>
        <p className={styles.who}>{s.title}</p>
        <p className={styles.status}>{priceText}</p>
      </div>
      <p className={v.hint} style={{ marginTop: 6 }}>
        {m.formats[s.format]}
        {s.durationMinutes ? ` · ${fill(m.durationValue, { n: s.durationMinutes })}` : ""}
      </p>
      {s.description ? <p style={{ marginTop: 8, whiteSpace: "pre-line" }}>{s.description}</p> : null}
      <Feedback error={a.error} done={a.done} errors={m.errors} />
      <div className={styles.buttons} style={{ marginTop: 12 }}>
        <button type="button" className={styles.secondary} onClick={() => setEditing(true)} aria-label={`${m.edit}: ${s.title}`}>
          {m.edit}
        </button>
        <button
          type="button"
          className={styles.danger}
          disabled={a.pending}
          aria-label={`${m.remove}: ${s.title}`}
          onClick={() => {
            if (window.confirm(fill(m.removeConfirm, { name: s.title }))) void a.run("DELETE", `/api/profile/services/${s.id}`, undefined, m.saved);
          }}
        >
          {m.remove}
        </button>
      </div>
    </li>
  );
}

export function ServicesEditor({ m, services, priceTexts, max }: { m: SM; services: ServiceValue[]; priceTexts: Record<string, string>; max: number }) {
  const a = useAction();
  return (
    <div className={v.upload}>
      {services.length === 0 ? <p className={v.intro}>{m.none}</p> : null}
      <ul className={styles.list} style={{ marginTop: 0 }}>
        {services.map((s) => (
          <ServiceItem key={s.id} m={m} s={s} priceText={priceTexts[s.id] ?? ""} />
        ))}
      </ul>
      {services.length < max ? (
        <form
          className={v.upload}
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const form = e.currentTarget;
            void a.run("POST", "/api/profile/services", serviceBody(form), m.created, () => form.reset());
          }}
        >
          <h3 className={v.docName}>{m.addTitle}</h3>
          <Feedback error={a.error} done={a.done} errors={m.errors} />
          <ServiceFields m={m} />
          <div className={styles.buttons}>
            <button type="submit" className={styles.primary} disabled={a.pending}>
              {m.add}
            </button>
          </div>
        </form>
      ) : (
        <p className={v.hint}>{fill(m.limit, { max })}</p>
      )}
    </div>
  );
}

// ---------- Parent: favourites and history ----------

type PM = Messages["parent"];

export function FavoriteButton({ m, specialistId, initial }: { m: PM; specialistId: string; initial: boolean }) {
  const [favorite, setFavorite] = useState(initial);
  const a = useAction();
  return (
    <div>
      <Feedback error={a.error} done={a.done} errors={m.errors} />
      <button
        type="button"
        className={favorite ? styles.secondary : styles.primary}
        aria-pressed={favorite}
        disabled={a.pending}
        onClick={() => {
          const next = !favorite;
          void a.run("POST", "/api/favorites", { specialistId, favorite: next }, next ? m.favorites.added : m.favorites.removed, () => setFavorite(next));
        }}
      >
        {favorite ? m.favorites.remove : m.favorites.add}
      </button>
    </div>
  );
}

export function ClearHistoryButton({ m }: { m: PM }) {
  const a = useAction();
  return (
    <div className={styles.actions}>
      <Feedback error={a.error} done={a.done} errors={m.errors} />
      <button type="button" className={styles.secondary} disabled={a.pending} onClick={() => void a.run("POST", "/api/history/clear", {}, m.history.cleared)}>
        {m.history.clear}
      </button>
    </div>
  );
}

// ---------- Parent: children ----------

export type ChildValue = {
  id: string; label: string; birthYear: number; directions: string[]; needs: string[]; needsOther: string; availability: Availability;
  city: string | null; interests: string; education: string;
};
type Cat = { slug: string; name: string };
/** City names for the child's city select. */
export type Geo = { cities: Record<string, string>; countries: Record<string, string> };

function ChildFields({ m, initial, categories, years, geo }: { m: PM["children"]; initial?: ChildValue; categories: Cat[]; years: number[]; geo: Geo }) {
  const uid = useId();
  // "Other" reveals a text field. A form reset (after adding a child) closes it again.
  const [otherOn, setOtherOn] = useState(initial?.needs.includes("other") ?? false);
  const needsRef = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    const form = needsRef.current?.closest("form");
    const off = () => setOtherOn(false);
    form?.addEventListener("reset", off);
    return () => form?.removeEventListener("reset", off);
  }, []);
  return (
    <>
      <div className={v.field}>
        <label htmlFor={`${uid}-l`}>{m.label}</label>
        <input id={`${uid}-l`} name="label" className={v.input} defaultValue={initial?.label} maxLength={40} aria-describedby={`${uid}-lh`} autoComplete="off" required />
        <p id={`${uid}-lh`} className={v.hint}>
          {m.labelHint}
        </p>
      </div>
      <div className={v.field}>
        <label htmlFor={`${uid}-y`}>{m.birthYear}</label>
        <select id={`${uid}-y`} name="birthYear" className={v.input} defaultValue={initial?.birthYear ?? ""} required>
          <option value="" disabled>
            {m.selectYear}
          </option>
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </div>
      <div className={v.field}>
        <label htmlFor={`${uid}-c`}>{m.city}</label>
        <select id={`${uid}-c`} name="city" className={v.input} defaultValue={initial?.city ?? ""} required>
          <option value="" disabled>
            {m.selectCity}
          </option>
          <CityOptions cities={geo.cities} countries={geo.countries} />
        </select>
      </div>
      <div className={v.field}>
        <label htmlFor={`${uid}-i`}>{m.interests}</label>
        <textarea id={`${uid}-i`} name="interests" className={v.input} style={{ minHeight: 88 }} defaultValue={initial?.interests} maxLength={500} required aria-describedby={`${uid}-ih`} />
        <p id={`${uid}-ih`} className={v.hint}>
          {m.interestsHint}
        </p>
      </div>
      <div className={v.field}>
        <label htmlFor={`${uid}-e`}>{m.education}</label>
        <textarea id={`${uid}-e`} name="education" className={v.input} style={{ minHeight: 88 }} defaultValue={initial?.education} maxLength={500} required aria-describedby={`${uid}-eh`} />
        <p id={`${uid}-eh`} className={v.hint}>
          {m.educationHint}
        </p>
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend style={{ fontWeight: 700, marginBottom: 8 }}>{m.directions}</legend>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 8 }}>
          {categories.map((c) => (
            <label key={c.slug} className={v.check} style={{ alignItems: "center" }}>
              <input type="checkbox" name="directions" value={c.slug} defaultChecked={initial?.directions.includes(c.slug)} style={{ width: 20, height: 20 }} />
              <span>{c.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset ref={needsRef} style={{ border: 0, padding: 0, margin: 0 }} aria-describedby={`${uid}-nh`}>
        <legend style={{ fontWeight: 700, marginBottom: 4 }}>{m.needs}</legend>
        <p id={`${uid}-nh`} className={v.hint} style={{ marginBottom: 8 }}>
          {m.needsHint}
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 8 }}>
          {Object.entries(m.needsOptions).map(([slug, name]) => (
            <label key={slug} className={v.check} style={{ alignItems: "center" }}>
              <input
                type="checkbox"
                name="needs"
                value={slug}
                defaultChecked={initial?.needs.includes(slug)}
                onChange={slug === "other" ? (e) => setOtherOn(e.target.checked) : undefined}
                aria-controls={slug === "other" && otherOn ? `${uid}-no` : undefined}
                style={{ width: 20, height: 20 }}
              />
              <span>{name}</span>
            </label>
          ))}
        </div>
        {otherOn ? (
          <div id={`${uid}-no`} className={v.field} style={{ marginTop: 12 }}>
            <label htmlFor={`${uid}-nt`}>{m.needsOtherLabel}</label>
            <input
              id={`${uid}-nt`}
              name="needsOther"
              className={v.input}
              defaultValue={initial?.needsOther}
              maxLength={200}
              required
              aria-describedby={`${uid}-nth`}
              autoComplete="off"
            />
            <p id={`${uid}-nth`} className={v.hint}>
              {m.needsOtherHint}
            </p>
          </div>
        ) : null}
      </fieldset>
    </>
  );
}

function childBody(form: HTMLFormElement) {
  const f = new FormData(form);
  return {
    label: String(f.get("label") ?? ""), birthYear: Number(f.get("birthYear") ?? 0), directions: f.getAll("directions").map(String),
    needs: f.getAll("needs").map(String), needsOther: String(f.get("needsOther") ?? ""), city: String(f.get("city") ?? ""),
    interests: String(f.get("interests") ?? ""), education: String(f.get("education") ?? ""),
  };
}

function ChildItem({ m, am, child, categories, years, currentYear, errors, scheduleHref, geo }: { m: PM["children"]; am: PM["availability"]; child: ChildValue; categories: Cat[]; years: number[]; currentYear: number; errors: Errors; scheduleHref: string; geo: Geo }) {
  const [editing, setEditing] = useState(false);
  const a = useAction();
  const title = child.label || m.untitled;
  const names = child.directions.map((d) => categories.find((c) => c.slug === d)?.name ?? d).join(", ");
  if (editing) {
    return (
      <li className={styles.item}>
        <form
          className={v.upload}
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            void a.run("POST", `/api/children/${child.id}`, childBody(e.currentTarget), m.saved, () => setEditing(false));
          }}
        >
          <Feedback error={a.error} done={null} errors={errors} />
          <ChildFields m={m} initial={child} categories={categories} years={years} geo={geo} />
          <div className={styles.buttons}>
            <button type="submit" className={styles.primary} disabled={a.pending}>
              {m.save}
            </button>
            <button type="button" className={styles.secondary} onClick={() => setEditing(false)}>
              {m.cancel}
            </button>
          </div>
        </form>
      </li>
    );
  }
  return (
    <li className={styles.item}>
      <div className={styles.head}>
        <p className={styles.who}>{title}</p>
        <p className={styles.status}>
          {fill(m.age, { n: Math.max(0, currentYear - child.birthYear) })}
          {child.city ? `, ${geo.cities[child.city] ?? child.city}` : null}
        </p>
      </div>
      {!child.city || !child.interests || !child.education ? <p className={v.hint} style={{ marginTop: 6 }}>{m.incomplete}</p> : null}
      {names ? <p className={v.hint} style={{ marginTop: 6 }}>{names}</p> : null}
      {child.needs.length > 0 ? (
        <p className={v.hint} style={{ marginTop: 6 }}>
          <strong>{m.needsShort}:</strong> {child.needs.map((n) => (n === "other" ? `${m.needsOptions.other}: ${child.needsOther}` : (m.needsOptions[n as keyof typeof m.needsOptions] ?? n))).join("; ")}
        </p>
      ) : null}
      <AvailabilitySummary m={am} value={child.availability} />
      <p className={v.hint} style={{ marginTop: 4 }}>
        {/* Lesson time is edited on the schedule page. */}
        <a href={`${scheduleHref}#child-${child.id}`} aria-label={`${am.inSchedule}: ${title}`}>
          {am.inSchedule}
        </a>
      </p>
      <Feedback error={a.error} done={a.done} errors={errors} />
      <div className={styles.buttons} style={{ marginTop: 12 }}>
        <button type="button" className={styles.secondary} onClick={() => setEditing(true)} aria-label={`${m.edit}: ${title}`}>
          {m.edit}
        </button>
        <button
          type="button"
          className={styles.danger}
          disabled={a.pending}
          aria-label={`${m.remove}: ${title}`}
          onClick={() => {
            if (window.confirm(m.removeConfirm)) void a.run("DELETE", `/api/children/${child.id}`, undefined, m.saved);
          }}
        >
          {m.remove}
        </button>
      </div>
    </li>
  );
}

export function ChildrenEditor({ m, items, categories, currentYear, max, scheduleHref, geo }: { m: PM; items: ChildValue[]; categories: Cat[]; currentYear: number; max: number; scheduleHref: string; geo: Geo }) {
  const a = useAction();
  const c = m.children;
  const years = Array.from({ length: 19 }, (_, i) => currentYear - i);
  return (
    <div className={v.upload}>
      {items.length === 0 ? <p className={v.intro}>{c.empty}</p> : null}
      <ul className={styles.list} style={{ marginTop: 0 }}>
        {items.map((child) => (
          <ChildItem key={child.id} m={c} am={m.availability} child={child} categories={categories} years={years} currentYear={currentYear} errors={m.errors} scheduleHref={scheduleHref} geo={geo} />
        ))}
      </ul>
      {items.length < max ? (
        <form
          className={v.upload}
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const form = e.currentTarget;
            void a.run("POST", "/api/children", childBody(form), c.created, () => form.reset());
          }}
        >
          <h3 className={v.docName}>{c.addTitle}</h3>
          <Feedback error={a.error} done={a.done} errors={m.errors} />
          <ChildFields m={c} categories={categories} years={years} geo={geo} />
          <div className={styles.buttons}>
            <button type="submit" className={styles.primary} disabled={a.pending}>
              {c.add}
            </button>
          </div>
        </form>
      ) : (
        <p className={v.hint}>{fill(c.limit, { max })}</p>
      )}
    </div>
  );
}

// ---------- Specialist: which child needs they work with ----------

/** Checkboxes of the fixed list ("other" is not offered: free text cannot be matched in the catalog) and a save button. */
export function SpecialistNeedsEditor({ m, initial, errors }: { m: PM["children"]; initial: string[]; errors: Errors }) {
  const a = useAction();
  const uid = useId();
  return (
    <form
      className={v.upload}
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const needs = new FormData(e.currentTarget).getAll("needs").map(String);
        void a.run("POST", "/api/profile/child-needs", { needs }, m.saved);
      }}
    >
      <Feedback error={a.error} done={a.done} errors={errors} />
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="sr-only">{m.needs}</legend>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 8 }}>
          {Object.entries(m.needsOptions)
            .filter(([slug]) => slug !== "other")
            .map(([slug, name]) => (
              <label key={slug} htmlFor={`${uid}-${slug}`} className={v.check} style={{ alignItems: "center" }}>
                <input id={`${uid}-${slug}`} type="checkbox" name="needs" value={slug} defaultChecked={initial.includes(slug)} style={{ width: 20, height: 20 }} />
                <span>{name}</span>
              </label>
            ))}
        </div>
      </fieldset>
      <div className={styles.buttons}>
        <button type="submit" className={styles.primary} disabled={a.pending}>
          {m.save}
        </button>
      </div>
    </form>
  );
}

// ---------- Individual: optional notes about themself (ADR 0011) ----------

type IM = Messages["individual"];

/**
 * Checkboxes of the fixed list, a separate consent that is required only when something is ticked, and a button that
 * deletes the notes together with the consent. The server checks the same rules.
 */
export function SelfNeedsEditor({ m, initial, consentAt, errors }: { m: IM; initial: string[]; consentAt: string | null; errors: Errors }) {
  const a = useAction();
  const uid = useId();
  const [ticked, setTicked] = useState<string[]>(initial);
  const [consent, setConsent] = useState(initial.length > 0);
  const needConsent = ticked.length > 0 && !consent;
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
        void a.run("POST", "/api/profile/self-needs", { needs: ticked, consent: ticked.length > 0 }, ticked.length > 0 ? m.saved : m.cleared);
      }}
    >
      <Feedback error={a.error} done={a.done} errors={{ ...errors, consent_required: m.consentRequired }} />
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="sr-only">{m.needsTitle}</legend>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 8 }}>
          {Object.entries(m.needsOptions).map(([slug, name]) => (
            <label key={slug} htmlFor={`${uid}-${slug}`} className={v.check} style={{ alignItems: "center" }}>
              <input
                id={`${uid}-${slug}`}
                type="checkbox"
                value={slug}
                checked={ticked.includes(slug)}
                onChange={(e) => setTicked((t) => (e.target.checked ? [...t, slug] : t.filter((x) => x !== slug)))}
                style={{ width: 20, height: 20 }}
              />
              <span>{name}</span>
            </label>
          ))}
        </div>
      </fieldset>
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
      <div className={styles.buttons}>
        <button type="submit" className={styles.primary} disabled={a.pending}>
          {m.save}
        </button>
        {initial.length > 0 ? (
          <button
            type="button"
            className={styles.secondary}
            disabled={a.pending}
            onClick={() =>
              void a.run("DELETE", "/api/profile/self-needs", undefined, m.cleared, () => {
                setTicked([]);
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

// ---------- Organization ----------

type OM = Messages["organizations"];
export type OrgValue = {
  name: string; orgType: string; city: string; description: string; address: string; phone: string; website: string; publicEmail: string; services: string; programs: string;
};

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className={v.field}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint ? (
        <p id={`${id}-h`} className={v.hint}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function OrganizationForm({
  m, initial, orgTypes, cities, countries, disabled, canSubmit, audiences: initialAudiences, groups,
}: {
  m: OM; initial: OrgValue; orgTypes: Record<string, string>; cities: Record<string, string>; countries: Record<string, string>; disabled: boolean; canSubmit: boolean;
  audiences: OrgAudience[]; groups: Messages["badges"]["options"]["features"];
}) {
  const uid = useId();
  const a = useAction();
  const [audiences, setAudiences] = useState<OrgAudience[]>(initialAudiences);
  const f = m.fields;
  const id = (k: string) => `${uid}-${k}`;
  const text = (k: keyof OrgValue, max: number, extra: Record<string, unknown> = {}) => (
    <input id={id(k)} name={k} className={v.input} defaultValue={initial[k]} maxLength={max} aria-describedby={(f as Record<string, string>)[`${k}Hint`] ? `${id(k)}-h` : undefined} {...extra} />
  );
  const area = (k: keyof OrgValue, max: number) => (
    <textarea id={id(k)} name={k} className={styles.textarea} rows={5} defaultValue={initial[k]} maxLength={max} aria-describedby={(f as Record<string, string>)[`${k}Hint`] ? `${id(k)}-h` : undefined} />
  );
  return (
    <form
      className={v.upload}
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const d = new FormData(e.currentTarget);
        const body = { ...Object.fromEntries(["name", "orgType", "city", "description", "address", "phone", "website", "publicEmail", "services", "programs"].map((k) => [k, String(d.get(k) ?? "")])), audiences };
        void a.run("POST", "/api/organization", body, m.saved);
      }}
    >
      <Feedback error={a.error} done={a.done} errors={m.errors} />
      <fieldset disabled={disabled || a.pending} className={v.upload} style={{ border: 0, padding: 0, margin: 0 }}>
        <Field id={id("name")} label={f.name}>{text("name", 160, { required: true })}</Field>
        <div className={v.filters} style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
          <Field id={id("orgType")} label={f.orgType}>
            <select id={id("orgType")} name="orgType" className={v.input} defaultValue={initial.orgType || "school"}>
              {Object.entries(orgTypes).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field id={id("city")} label={f.city}>
            <select id={id("city")} name="city" className={v.input} defaultValue={initial.city} required>
              <CityOptions cities={cities} countries={countries} />
            </select>
          </Field>
        </div>
        <Field id={id("description")} label={f.description} hint={f.descriptionHint}>{area("description", 2000)}</Field>
        <Field id={id("services")} label={f.services} hint={f.servicesHint}>{area("services", 2000)}</Field>
        <Field id={id("programs")} label={f.programs} hint={f.programsHint}>{area("programs", 2000)}</Field>
        <CheckGroup id={id("aud")} name="audiences" legend={f.audiences} hint={f.audiencesHint} selectedLabel={f.audiencesSelected} groups={groups} value={audiences} onChange={setAudiences} />
        <Field id={id("address")} label={f.address}>{text("address", 200, { autoComplete: "street-address" })}</Field>
        <div className={v.filters} style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
          <Field id={id("phone")} label={f.phone} hint={f.phoneHint}>{text("phone", 30, { type: "tel", inputMode: "tel" })}</Field>
          <Field id={id("publicEmail")} label={f.publicEmail}>{text("publicEmail", 254, { type: "email" })}</Field>
        </div>
        <Field id={id("website")} label={f.website} hint={f.websiteHint}>{text("website", 200, { type: "url", placeholder: "https://" })}</Field>
        <div className={styles.buttons}>
          <button type="submit" className={styles.primary}>
            {m.save}
          </button>
        </div>
      </fieldset>
      {canSubmit ? <SubmitOrganization m={m} /> : null}
    </form>
  );
}

function SubmitOrganization({ m }: { m: OM }) {
  const a = useAction();
  return (
    <div className={styles.actions}>
      <Feedback error={a.error} done={a.done} errors={m.errors} />
      <button type="button" className={styles.secondary} disabled={a.pending} onClick={() => void a.run("POST", "/api/organization/submit", {}, m.submitted)}>
        {m.submit}
      </button>
    </div>
  );
}
