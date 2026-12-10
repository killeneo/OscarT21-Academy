import { isAdmin, isClient, isOrganization, isProfessional, isStaff, type RoleHolder } from "@/lib/auth/roles";
import type { Locale, Messages } from "@/lib/i18n";
import { unreadCount } from "@/lib/notifications/service";
import { LangSwitcher } from "./lang-switcher";
import { LogoMark } from "./icons";
import { LogoutButton } from "./logout-button";
import styles from "./search.module.css";

type Props = {
  lang: Locale;
  brand: string;
  displayName: string;
  /** Session user's id: only used to count their own unread notifications. */
  userId: string;
  /** The session user's kind and roles (ADR 0013): sections follow every role the person has. */
  account: RoleHolder;
  m: Messages;
  current: "search" | "organizations" | "organization" | "requests" | "verification" | "moderation" | "admin" | "notifications" | "account" | "settings" | "home" | "diary";
};

/** Header for the signed-in area: brand, section links, user name and log out. */
export async function AppHeader({ lang, brand, displayName, userId, account, m, current }: Props) {
  const staff = isStaff(account);
  const professional = isProfessional(account);
  // Professionals' start page is their week; a professional who also looks for a specialist finds the catalog apart.
  const showSearch = !professional || isClient(account);
  const unread = await unreadCount(userId).catch(() => 0);
  return (
    <header className={styles.appHeader}>
      {/* Row 1: brand and the account controls. Row 2: sections, one line (scrolls sideways on narrow screens). */}
      <div className={styles.appBar}>
        <a href={`/${lang}`} className={styles.logo}>
          <LogoMark style={{ height: 46 }} />
          <span className={`${styles.logoText} wordmark`}>{brand}</span>
        </a>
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
      <div className={styles.appNavBar}>
        <nav aria-label={m.search.navLabel} className={styles.appNav}>
          {/* Administrators start on the dashboard, so it comes first. */}
          {isAdmin(account) ? (
            <a href={`/${lang}/admin`} aria-current={current === "admin" ? "page" : undefined}>
              {m.admin.nav}
            </a>
          ) : null}
          {professional ? (
            <a href={`/${lang}`} aria-current={current === "home" ? "page" : undefined}>
              {m.lessons.navHome}
            </a>
          ) : null}
          {showSearch ? (
            <a href={professional ? `/${lang}/specialists` : `/${lang}`} aria-current={current === "search" ? "page" : undefined}>
              {m.search.navSearch}
            </a>
          ) : null}
          <a href={`/${lang}/organizations`} aria-current={current === "organizations" ? "page" : undefined}>
            {m.organizations.nav}
          </a>
          {staff ? (
            <a href={`/${lang}/moderation`} aria-current={current === "moderation" ? "page" : undefined}>
              {m.moderation.nav}
            </a>
          ) : isOrganization(account) ? (
            <a href={`/${lang}/organization`} aria-current={current === "organization" ? "page" : undefined}>
              {m.organizations.myNav}
            </a>
          ) : (
            <a href={`/${lang}/requests`} aria-current={current === "requests" ? "page" : undefined}>
              {m.requests.nav}
            </a>
          )}
          {professional ? (
            <a href={`/${lang}/verification`} aria-current={current === "verification" ? "page" : undefined}>
              {m.verification.nav}
            </a>
          ) : null}
          <a
            href={`/${lang}/notifications`}
            aria-current={current === "notifications" ? "page" : undefined}
            aria-label={unread > 0 ? m.notifications.navUnread.replace("{n}", String(unread)) : undefined}
          >
            {m.notifications.nav}
            {unread > 0 ? (
              <span className={styles.badge} aria-hidden="true">
                {unread > 99 ? "99+" : unread}
              </span>
            ) : null}
          </a>
          <a href={`/${lang}/account`} aria-current={current === "account" ? "page" : undefined}>
            {m.search.navAccount}
          </a>
          <a href={`/${lang}/settings`} aria-current={current === "settings" ? "page" : undefined}>
            {m.search.navSettings}
          </a>
        </nav>
      </div>
    </header>
  );
}
