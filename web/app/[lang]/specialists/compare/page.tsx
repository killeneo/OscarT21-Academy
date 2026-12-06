import { isClient, isProfessional } from "@/lib/auth/roles";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { AppHeader } from "@/components/app-header";
import { CompareTable, EmptyState, type CompareGroup, type CompareRow } from "@/components/compare-table";
import compareStyles from "@/components/compare.module.css";
import styles from "@/components/search.module.css";
import { getSessionUser } from "@/lib/auth/session";
import { compareHref, MAX_COMPARE } from "@/lib/compare/store";
import { getMessages, hasLocale, localeNames, type Locale } from "@/lib/i18n";
import { getSpecialistsForCompare, type CompareSpecialist } from "@/lib/search/specialists";

export async function generateMetadata({ params }: PageProps<"/[lang]/specialists/compare">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.compare.pageTitle} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

type SearchParamsPromise = Promise<Record<string, string | string[] | undefined>>;
const TONES = ["gold", "teal", "emerald", "sand"] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `?ids=a,b,c`: only well-formed ids, no duplicates, at most MAX_COMPARE. */
function parseIds(raw: string | string[] | undefined): string[] {
  const text = (Array.isArray(raw) ? raw.join(",") : (raw ?? "")).slice(0, 400);
  return [...new Set(text.split(",").map((x) => x.trim().toLowerCase()).filter((x) => UUID_RE.test(x)))].slice(0, MAX_COMPARE);
}

function buildGroups(list: CompareSpecialist[], lang: Locale): CompareGroup[] {
  const m = getMessages(lang);
  const c = m.compare;
  const s = m.search;
  const nf = new Intl.NumberFormat(localeNames[lang].numbers, { maximumFractionDigits: 0 });
  const rf = new Intl.NumberFormat(localeNames[lang].numbers, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const row = (key: keyof typeof c.rows, better: CompareRow["better"], bar: boolean, cell: (p: CompareSpecialist) => { text: string; score: number | null }): CompareRow => ({
    key,
    label: c.rows[key],
    better,
    bar,
    cells: list.map(cell),
  });
  const num = (v: number) => ({ text: nf.format(v), score: v });

  return [
    {
      key: "main",
      title: c.groups.main,
      rows: [
        row("category", null, false, (p) => ({ text: p.categoryName[lang] ?? p.categoryName.ru ?? p.category, score: null })),
        row("verified", "high", false, (p) => ({ text: p.verified ? c.yes : c.no, score: p.verified ? 1 : 0 })),
        row("city", null, false, (p) => ({ text: s.cities[p.city as keyof typeof s.cities] ?? p.city, score: null })),
        row("formats", "high", false, (p) => ({
          text: p.formats.map((f) => s.formats[f as keyof typeof s.formats] ?? f).join(", ") || c.noValue,
          // More formats = more ways to work with the family.
          score: p.formats.length,
        })),
      ],
    },
    {
      key: "price",
      title: c.groups.price,
      rows: [
        row("priceFrom", "low", true, (p) => num(p.priceFrom)),
        row("priceTo", "low", true, (p) => num(p.priceTo)),
        row("minService", "low", true, (p) => (p.minServicePrice === null ? { text: c.noServices, score: null } : num(p.minServicePrice))),
      ],
    },
    {
      key: "experience",
      title: c.groups.experience,
      rows: [
        row("experience", "high", true, (p) => num(p.experienceYears)),
        // Scored by how wide the age range is; the text shows the range itself.
        row("ages", "high", false, (p) => ({ text: `${p.ageMin}–${p.ageMax}`, score: p.ageMax - p.ageMin })),
      ],
    },
    {
      key: "reviews",
      title: c.groups.reviews,
      rows: [
        row("rating", "high", true, (p) => (p.reviewsCount > 0 ? { text: `★ ${rf.format(p.ratingAvg)}`, score: p.ratingAvg } : { text: c.noRating, score: null })),
        row("reviewsCount", "high", true, (p) => num(p.reviewsCount)),
      ],
    },
    {
      key: "services",
      title: c.groups.services,
      rows: [row("servicesCount", "high", true, (p) => num(p.servicesCount))],
    },
  ];
}

async function Body({ lang, searchParams }: { lang: Locale; searchParams: SearchParamsPromise }) {
  const query = await searchParams;
  const ids = parseIds(query.ids);
  // Server-side gate, as for the catalog: comparison data is only for signed-in users.
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect(`/${lang}/login?next=${encodeURIComponent(compareHref(lang, ids))}`);
  if (isProfessional(user) && !isClient(user)) redirect(`/${lang}/account`);

  const m = getMessages(lang);
  const c = m.compare;

  let list: CompareSpecialist[] | null = null;
  try {
    list = await getSpecialistsForCompare(ids);
  } catch (err) {
    console.error("compare lookup failed:", err instanceof Error ? err.message : "unknown error");
  }
  const found = new Set(list?.map((p) => p.id.toLowerCase()) ?? []);
  const missing = list ? ids.filter((id) => !found.has(id)) : [];

  return (
    <>
      <a className="skip-link" href="#main">
        {m.common.skipToContent}
      </a>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} account={user} m={m} current="search" />
      <main id="main" className={styles.page}>
        <a href={`/${lang}/specialists`} className={compareStyles.back}>
          <span aria-hidden="true">←</span> {c.backToCatalog}
        </a>
        <h1 className={styles.title}>{c.pageTitle}</h1>
        <p className={styles.subtitle}>{c.subtitle}</p>

        {missing.length > 0 ? (
          <p className={compareStyles.notice} role="status">
            {c.missing}
          </p>
        ) : null}

        {list === null ? (
          <div className={styles.error} role="alert" style={{ marginTop: 24 }}>
            <h2>{c.errorTitle}</h2>
            <p>{c.errorText}</p>
          </div>
        ) : list.length === 0 ? (
          <EmptyState m={c} lang={lang} />
        ) : (
          <CompareTable
            m={c}
            lang={lang}
            verifiedText={m.search.verified}
            notVerifiedText={m.search.notVerified}
            demoText={m.search.demo}
            columns={list.map((p) => ({
              id: p.id,
              name: p.displayName,
              category: p.categoryName[lang] ?? p.categoryName.ru ?? p.category,
              verified: p.verified,
              isDemo: p.isDemo,
              tone: TONES[p.displayName.length % TONES.length],
            }))}
            groups={buildGroups(list, lang)}
            missing={missing}
          />
        )}
      </main>
    </>
  );
}

export default async function ComparePage({ params, searchParams }: PageProps<"/[lang]/specialists/compare">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return (
    <Suspense fallback={null}>
      <Body lang={lang} searchParams={searchParams} />
    </Suspense>
  );
}
