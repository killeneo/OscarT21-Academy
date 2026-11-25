import type { Locale, Messages } from "@/lib/i18n";
import { LangSwitcher } from "./lang-switcher";
import { LogoMark } from "./icons";
import { LogoutButton } from "./logout-button";
import styles from "./search.module.css";

type Props = {
  lang: Locale;
  brand: string;
  displayName: string;
  /** Session role: specialists also get "Documents", moderators and administrators "Moderation". */
  role: string;
  m: Messages;
  current: "search" | "requests" | "verification" | "moderation" | "admin" | "account" | "settings";
};

/** Header for the signed-in area: brand, section links, user name and log out. */
export function AppHeader({ lang, brand, displayName, role, m, current }: Props) {
  const staff = role === "moderator" || role === "admin";
  return (
    <header className={styles.appHeader}>
      <div className={styles.appBar}>
        <a href={`/${lang}`} className={styles.logo}>
          <LogoMark style={{ height: 32 }} />
          {brand}
        </a>
        <nav aria-label={m.search.navLabel} className={styles.appNav}>
          <a href={`/${lang}`} aria-current={current === "search" ? "page" : undefined}>
            {m.search.navSearch}
          </a>
          {staff ? (
            <a href={`/${lang}/moderation`} aria-current={current === "moderation" ? "page" : undefined}>
              {m.moderation.nav}
            </a>
          ) : (
            <a href={`/${lang}/requests`} aria-current={current === "requests" ? "page" : undefined}>
              {m.requests.nav}
            </a>
          )}
          {role === "admin" ? (
            <a href={`/${lang}/admin/users`} aria-current={current === "admin" ? "page" : undefined}>
              {m.admin.nav}
            </a>
          ) : null}
          {role === "specialist" ? (
            <a href={`/${lang}/verification`} aria-current={current === "verification" ? "page" : undefined}>
              {m.verification.nav}
            </a>
          ) : null}
          <a href={`/${lang}/account`} aria-current={current === "account" ? "page" : undefined}>
            {m.search.navAccount}
          </a>
          <a href={`/${lang}/settings`} aria-current={current === "settings" ? "page" : undefined}>
            {m.search.navSettings}
          </a>
        </nav>
        <div className={styles.appUser}>
          <LangSwitcher current={lang} label={m.nav.langLabel} />
          {displayName ? <span className={styles.userName}>{displayName}</span> : null}
          <LogoutButton
            lang={lang}
            label={m.auth.account.logout}
            busyLabel={m.auth.account.loggingOut}
            className={styles.logoutBtn}
          />
        </div>
      </div>
    </header>
  );
}
