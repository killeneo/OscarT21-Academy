"use client";

import { useId, useState, type FormEvent } from "react";
import type { PersonRole } from "@/lib/auth/roles";
import type { Messages } from "@/lib/i18n";
import { Feedback, useAction } from "./cabinet-forms";
import { RolePicker, focusFirstRole } from "./role-picker";
import styles from "./requests.module.css";
import v from "./verification.module.css";

/**
 * "My roles" in settings (ADR 0013): the same checkboxes as at sign-up, for a person account. At least one role; the
 * server refuses to drop a role that still has open requests and says which.
 */
export function RolesEditor({ m, roleTexts, initial }: { m: Messages["rolesSettings"]; roleTexts: Messages["accountRoles"]; initial: PersonRole[] }) {
  const a = useAction();
  const uid = useId();
  const [roles, setRoles] = useState<PersonRole[]>(initial);
  const missing = roles.length === 0;

  return (
    <form
      noValidate
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (missing) {
          a.setError("roles_required");
          focusFirstRole(e.currentTarget);
          return;
        }
        void a.run("POST", "/api/profile/roles", { roles }, m.saved);
      }}
    >
      <div id={`${uid}-feedback`}>
        <Feedback error={a.error} done={a.done} errors={m.errors} />
      </div>
      <RolePicker
        m={roleTexts}
        value={{ kind: "person", roles }}
        onChange={(next) => {
          if (next.kind === "person") setRoles(next.roles);
        }}
        allowOrganization={false}
        errorId={`${uid}-feedback`}
        invalid={missing && a.error === "roles_required"}
      />
      <p className={v.hint}>{m.keepsData}</p>
      <div className={styles.buttons}>
        <button type="submit" className={styles.primary} disabled={a.pending}>
          {m.save}
        </button>
      </div>
    </form>
  );
}
