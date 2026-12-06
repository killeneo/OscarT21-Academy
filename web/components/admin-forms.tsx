"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import type { PersonRole } from "@/lib/auth/roles";
import type { Messages } from "@/lib/i18n";
import { RolePicker } from "./role-picker";
import styles from "./requests.module.css";
import v from "./verification.module.css";

type M = Messages["admin"];

async function postAdmin(url: string, payload: Record<string, unknown>): Promise<{ ok: true } | { ok: false; code: string }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: string } } | null;
    return res.ok && data?.ok ? { ok: true } : { ok: false, code: data?.error?.code ?? "server_error" };
  } catch {
    return { ok: false, code: "network" };
  }
}

const errorText = (m: M, code: string | null) =>
  code ? (Object.hasOwn(m.errors, code) ? m.errors[code as keyof M["errors"]] : m.errors.server_error) : null;

/** Suspend (with a required reason) or reactivate one account. The server re-checks every rule. */
export function UserStatusAction({ m, userId, status, userName }: { m: M; userId: string; status: "active" | "suspended"; userName: string }) {
  const router = useRouter();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: "suspend" | "reactivate", reason = "") {
    if (action === "suspend" && reason.trim() === "") {
      setError("reason_required");
      document.getElementById(`${uid}-reason`)?.focus();
      return;
    }
    setPending(true);
    setError(null);
    const res = await postAdmin(`/api/admin/users/${encodeURIComponent(userId)}/status`, { action, reason });
    setPending(false);
    if (res.ok) {
      setOpen(false);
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
      </div>
      {status === "suspended" ? (
        <button type="button" className={styles.secondary} disabled={pending} onClick={() => void run("reactivate")} aria-label={`${m.users.reactivate}: ${userName}`}>
          {m.users.reactivate}
        </button>
      ) : open ? (
        <form
          className={styles.declineForm}
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            void run("suspend", String(new FormData(e.currentTarget).get("reason") ?? ""));
          }}
        >
          <label htmlFor={`${uid}-reason`}>{m.users.reasonLabel}</label>
          <textarea id={`${uid}-reason`} name="reason" rows={3} maxLength={500} className={styles.textarea} aria-describedby={`${uid}-hint`} aria-invalid={error === "reason_required" ? true : undefined} />
          <p id={`${uid}-hint`} className={v.hint}>
            {m.users.reasonHint}
          </p>
          <div className={styles.buttons}>
            <button type="submit" className={styles.danger} disabled={pending}>
              {m.users.confirmSuspend}
            </button>
            <button type="button" className={styles.secondary} disabled={pending} onClick={() => setOpen(false)}>
              {m.users.cancel}
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className={styles.danger} onClick={() => setOpen(true)} aria-label={`${m.users.suspend}: ${userName}`}>
          {m.users.suspend}
        </button>
      )}
    </div>
  );
}


/** Erases a suspended account for good: a required reason and an explicit confirmation. The server re-checks every rule. */
export function EraseAccountAction({ m, userId, userName, listHref }: { m: M; userId: string; userName: string; listHref: string }) {
  const router = useRouter();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(reason: string) {
    if (reason.trim() === "") {
      setError("reason_required");
      document.getElementById(`${uid}-reason`)?.focus();
      return;
    }
    setPending(true);
    setError(null);
    const res = await postAdmin(`/api/admin/users/${encodeURIComponent(userId)}/erase`, { reason });
    setPending(false);
    if (res.ok) router.push(listHref);
    else setError(res.code);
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
      </div>
      {open ? (
        <form
          className={styles.declineForm}
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            void run(String(new FormData(e.currentTarget).get("reason") ?? ""));
          }}
        >
          <p id={`${uid}-hint`} className={v.hint}>
            {m.users.eraseHint}
          </p>
          <label htmlFor={`${uid}-reason`}>{m.users.eraseReasonLabel}</label>
          <textarea id={`${uid}-reason`} name="reason" rows={3} maxLength={500} className={styles.textarea} aria-describedby={`${uid}-hint`} aria-invalid={error === "reason_required" ? true : undefined} />
          <div className={styles.buttons}>
            <button type="submit" className={styles.danger} disabled={pending}>
              {m.users.confirmErase}
            </button>
            <button type="button" className={styles.secondary} disabled={pending} onClick={() => setOpen(false)}>
              {m.users.cancel}
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className={styles.danger} onClick={() => setOpen(true)} aria-label={`${m.users.erase}: ${userName}`}>
          {m.users.erase}
        </button>
      )}
    </div>
  );
}

type Locales = { code: string; label: string }[];

/** Create (no `slug` given) or edit one category. */
export function CategoryForm({
  m, locales, slug, initial,
}: {
  m: M;
  locales: Locales;
  slug?: string;
  initial: { name: Record<string, string>; sortOrder: number; isActive: boolean };
}) {
  const router = useRouter();
  const uid = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const creating = slug === undefined;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const name: Record<string, string> = {};
    for (const l of locales) name[l.code] = String(f.get(`name-${l.code}`) ?? "");
    const payload = {
      ...(creating ? { slug: String(f.get("slug") ?? "").trim() } : {}),
      name,
      sortOrder: Number(f.get("sortOrder") ?? 0),
      isActive: f.get("isActive") === "on",
    };
    setPending(true);
    setError(null);
    setDone(false);
    const res = await postAdmin(creating ? "/api/admin/categories" : `/api/admin/categories/${encodeURIComponent(slug)}`, payload);
    setPending(false);
    if (res.ok) {
      setDone(true);
      if (creating) form.reset();
      router.refresh();
    } else setError(res.code);
  }

  const err = errorText(m, error);
  const c = m.categories;
  return (
    <form className={v.upload} onSubmit={onSubmit}>
      <div aria-live="polite">
        {err ? (
          <p className={styles.error}>
            {err}
          </p>
        ) : null}
        {done ? (
          <p className={v.ok}>
            {creating ? c.created : c.saved}
          </p>
        ) : null}
      </div>
      {creating ? (
        <div className={v.field}>
          <label htmlFor={`${uid}-slug`}>{c.slug}</label>
          <input id={`${uid}-slug`} name="slug" className={v.input} required pattern="[a-z_]{1,40}" maxLength={40} aria-describedby={`${uid}-slugh`} autoComplete="off" />
          <p id={`${uid}-slugh`} className={v.hint}>
            {c.slugHint}
          </p>
        </div>
      ) : null}
      <fieldset className={v.upload} style={{ border: 0, padding: 0, margin: 0 }} aria-describedby={`${uid}-nh`}>
        <p id={`${uid}-nh`} className={v.hint}>
          {c.nameHint}
        </p>
        {locales.map((l) => (
          <div key={l.code} className={v.field}>
            <label htmlFor={`${uid}-n-${l.code}`}>{c.nameIn.replace("{lang}", l.label)}</label>
            <input id={`${uid}-n-${l.code}`} name={`name-${l.code}`} className={v.input} defaultValue={initial.name[l.code] ?? ""} maxLength={80} required={l.code === "ru"} lang={l.code === "uz-cyrl" ? "uz-Cyrl" : l.code} />
          </div>
        ))}
      </fieldset>
      <div className={v.field}>
        <label htmlFor={`${uid}-order`}>{c.sortOrder}</label>
        <input id={`${uid}-order`} name="sortOrder" type="number" inputMode="numeric" min={0} max={10000} className={v.input} defaultValue={initial.sortOrder} required />
      </div>
      <label className={v.check} style={{ alignItems: "center" }}>
        <input type="checkbox" name="isActive" defaultChecked={initial.isActive} style={{ width: 22, height: 22 }} />
        <span>{c.active}</span>
      </label>
      <div className={styles.buttons}>
        <button type="submit" className={styles.primary} disabled={pending}>
          {creating ? c.create : c.save}
        </button>
      </div>
    </form>
  );
}

/**
 * Changes a person's roles (ADR 0013): the sign-up checkboxes and a required reason. The server re-checks every rule,
 * including the open requests that keep a role in place.
 */
export function AdminRolesForm({
  m,
  roleTexts,
  roleErrors,
  userId,
  initial,
}: {
  m: M;
  roleTexts: Messages["accountRoles"];
  roleErrors: Messages["rolesSettings"]["errors"];
  userId: string;
  initial: PersonRole[];
}) {
  const router = useRouter();
  const uid = useId();
  const [roles, setRoles] = useState<PersonRole[]>(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reason = String(new FormData(e.currentTarget).get("reason") ?? "");
    setDone(false);
    if (roles.length === 0) return setError("roles_required");
    if (reason.trim() === "") {
      setError("reason_required");
      document.getElementById(`${uid}-reason`)?.focus();
      return;
    }
    setPending(true);
    setError(null);
    const res = await postAdmin(`/api/admin/users/${encodeURIComponent(userId)}/roles`, { roles, reason });
    setPending(false);
    if (res.ok) {
      setDone(true);
      router.refresh();
    } else setError(res.code);
  }

  const err = error ? (Object.hasOwn(roleErrors, error) ? roleErrors[error as keyof typeof roleErrors] : errorText(m, error)) : null;
  return (
    <form className={styles.declineForm} onSubmit={onSubmit} noValidate>
      <div aria-live="polite" id={`${uid}-feedback`}>
        {err ? <p className={styles.error}>{err}</p> : null}
        {done ? <p className={v.ok}>{m.userRoles.saved}</p> : null}
      </div>
      <RolePicker
        m={roleTexts}
        value={{ kind: "person", roles }}
        onChange={(next) => {
          if (next.kind === "person") setRoles(next.roles);
        }}
        allowOrganization={false}
        legend={m.userRoles.title}
        errorId={`${uid}-feedback`}
        invalid={error === "roles_required"}
      />
      <label htmlFor={`${uid}-reason`}>{m.users.reasonLabel}</label>
      <textarea id={`${uid}-reason`} name="reason" rows={3} maxLength={500} className={styles.textarea} aria-describedby={`${uid}-hint`} aria-invalid={error === "reason_required" ? true : undefined} />
      <p id={`${uid}-hint`} className={v.hint}>
        {m.userRoles.reasonHint}
      </p>
      <div className={styles.buttons}>
        <button type="submit" className={styles.primary} disabled={pending}>
          {m.userRoles.save}
        </button>
      </div>
    </form>
  );
}
