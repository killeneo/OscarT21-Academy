// How an account's kind and roles are written in the UI (ADR 0013). Pure.
import { profileKind, type ProfileKind, type RoleHolder } from "@/lib/auth/roles";
import type { Messages } from "@/lib/i18n";

/** "Ученик, Эксперт" for a person; the kind ("Организация", "Модератор") for the other accounts. */
export function accountLabel(m: Messages["accountRoles"], who: RoleHolder): string {
  if (who.accountKind !== "person") return m.kinds[who.accountKind];
  return who.roles.length > 0 ? who.roles.map((r) => m.names[r]).join(", ") : m.kinds.person;
}

/** Which cabinet subtitle fits best: the one of the profile the account fills, or the staff one. */
export function subtitleKey(who: RoleHolder): ProfileKind | "staff" {
  return profileKind(who) ?? "staff";
}
