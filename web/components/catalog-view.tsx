import { isParent } from "@/lib/auth/roles";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AppHeader } from "@/components/app-header";
import { CompareTray } from "@/components/compare";
import { SpecialistSearch } from "@/components/specialist-search";
import { allow } from "@/lib/auth/rate-limit";
import type { SessionUser } from "@/lib/auth/session";
import { getMessages, type Locale } from "@/lib/i18n";
import { buildQuery, parseSearchParams, type SearchFilters } from "@/lib/search/params";
import { listCategories, scheduleChildren, searchSpecialists, type Category, type ScheduleChild, type SearchResult } from "@/lib/search/specialists";
import styles from "@/components/search.module.css";

type Query = Record<string, string | string[] | undefined>;

/**
 * The signed-in home screen: header + specialist catalog. Used for `/[lang]` (the home page once signed in)
 * and for `/[lang]/specialists`. The caller has already verified the session.
 */
export async function CatalogView({ lang, user, query, base, before }: { lang: Locale; user: SessionUser; query: Query; base: string; before?: ReactNode }) {
  const m = getMessages(lang);
  const filters = parseSearchParams(query);

  // The plain GET form sends every field, empty ones too (age=&city=&…&verified=0&verified=1). Such an address is
  // replaced once by the short one, so links people copy and share contain only what they actually chose.
  const canonical = buildQuery(filters);
  const sent = Object.entries(query).flatMap(([k, v]) => (Array.isArray(v) ? v : [v ?? ""]).map((x) => `${k}=${x}`)).sort();
  const wanted = [...new URLSearchParams(canonical).entries()].map(([k, v]) => `${k}=${v}`).sort();
  if (sent.join("&") !== wanted.join("&")) redirect(`${base}${canonical}`);

  let data: { categories: Category[]; result: SearchResult; filters: SearchFilters; kids: ScheduleChild[] | null } | null = null;
  try {
    // A human opens a few catalog pages a minute; a script hammering the search (the costly query) is slowed down.
    if (!(await allow(`catalog:user:${user.id}`, 120, 60))) throw new Error("rate limited");
    // The schedule filter is for parents only. Each ticked child must be one of the viewer's own children with a
    // schedule; any other id (someone else's, deleted, malformed) is dropped as if it had not been sent. Several
    // ticked children: a specialist fits when their free time meets the schedule of at least one of them.
    const own = isParent(user) ? await scheduleChildren(user.id) : null;
    const picked = (own ?? []).filter((k) => k.hasSchedule && filters.children.includes(k.id));
    const effective = { ...filters, children: picked.map((k) => k.id) };
    const cellsOf = picked.length > 0 ? [...new Set(picked.flatMap((k) => k.freeCells))] : null;
    // The needs filter works the same way: only own children that have listed needs count.
    const pickedNeeds = (own ?? []).filter((k) => k.hasNeeds && filters.needsChildren.includes(k.id));
    effective.needsChildren = pickedNeeds.map((k) => k.id);
    const needSets = pickedNeeds.length > 0 ? pickedNeeds.map((k) => k.needs) : null;
    const [categories, first] = await Promise.all([listCategories(), searchSpecialists(effective, cellsOf, needSets)]);
    // A page beyond the last one falls back to the first page instead of an empty list.
    const result = first.page > first.pageCount ? await searchSpecialists({ ...effective, page: 1 }, cellsOf, needSets) : first;
    const kids = own ? own.map(({ id, label, hasSchedule, hasNeeds }) => ({ id, label, hasSchedule, hasNeeds })) : null;
    data = { categories, result, filters: { ...effective, page: result.page }, kids };
  } catch (err) {
    console.error("specialist search failed:", err instanceof Error ? err.message : "unknown error");
  }

  return (
    <>
      <a className="skip-link" href="#main">
        {m.common.skipToContent}
      </a>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="search" />
      <main id="main" className={styles.page}>
        <h1 className={styles.title}>{m.search.pageTitle}</h1>
        <p className={styles.subtitle}>{m.search.subtitle}</p>
        {before}
        {data ? (
          <SpecialistSearch lang={lang} m={m.search} mc={m.compare} roleNames={m.accountRoles.names} filters={data.filters} categories={data.categories} result={data.result} base={base} kids={data.kids} scheduleHref={`/${lang}/account`} />
        ) : (
          <div className={styles.error} role="alert">
            <h2>{m.search.errorTitle}</h2>
            <p>{m.search.errorText}</p>
          </div>
        )}
      </main>
      <CompareTray m={m.compare} lang={lang} />
    </>
  );
}
