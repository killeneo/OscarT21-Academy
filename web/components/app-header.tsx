import type { Locale, Messages } from "@/lib/i18n";
import { unreadCount } from "@/lib/notifications/service";
import { LangSwitcher } from "./lang-switcher";
import { LogoMark } from "./icons";
import { LogoutButton } from "./logout-button";
import styles from "./search.module.css";
import { isClient } from "@/lib/auth/roles";

type Props = {
  lang: Locale;
  brand: string;
  displayName: string;
  /** Session user's id: only used to count their own unread notifications. */
  userId: string;
  /** Session role: specialists also get "Documents", moderators and administrators "Moderation". */
  role: string;
  m: Messages;
  current: "search" | "organizations" | "organization" | "requests" | "verification" | "moderation" | "admin" | "notifications" | "account" | "settings" | "home" | "diary";
};

/** Header for the signed-in area: brand, section links, user name and log out. */
export async function AppHeader({ lang, brand, displayName, userId, role, m, current }: Props) {
  const staff = role === "moderator" || role === "admin";
  const unread = await unreadCount(userId).catch(() => 0);
  return (
    <header className={styles.appHeader}>
      {/* Row 1: brand and the account controls. Row 2: sections, one line (scrolls sideways on narrow screens). */}
      <div className={styles.appBar}>
        <a href={`/${lang}`} className={styles.logo}>
          <LogoMark style={{ height: 32 }} />
          <span className={styles.logoText}>{brand}</span>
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
          {role === "specialist" ? (
            <a href={`/${lang}`} aria-current={current === "home" ? "page" : undefined}>
              {m.lessons.navHome}
            </a>
          ) : (
            <a href={`/${lang}`} aria-current={current === "search" ? "page" : undefined}>
              {m.search.navSearch}
            </a>
          )}
          <a href={`/${lang}/organizations`} aria-current={current === "organizations" ? "page" : undefined}>
            {m.organizations.nav}
          </a>
          {staff ? (
            <a href={`/${lang}/moderation`} aria-current={current === "moderation" ? "page" : undefined}>
              {m.moderation.nav}
            </a>
          ) : role === "organization" ? (
            <a href={`/${lang}/organization`} aria-current={current === "organization" ? "page" : undefined}>
              {m.organizations.myNav}
            </a>
          ) : (
            <a href={`/${lang}/requests`} aria-current={current === "requests" ? "page" : undefined}>
              {m.requests.nav}
            </a>
          )}
          {isClient(role) || role === "specialist" ? (
            <a href={`/${lang}/diary`} aria-current={current === "diary" ? "page" : undefined}>
              {m.diary.nav}
            </a>
          ) : null}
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
