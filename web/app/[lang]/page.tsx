import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import {
  AudienceBar,
  Categories,
  CtaBand,
  Faq,
  Hero,
  Roles,
  SpecialistCatalog,
  Stats,
  ValueProp,
} from "@/components/home-sections";
import { CatalogView } from "@/components/catalog-view";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { SpecialistHome } from "@/components/specialist-home";
import { ParentLessons } from "@/components/parent-lessons";
import { getSessionUser } from "@/lib/auth/session";
import { getMessages, hasLocale, localeNames, type Locale } from "@/lib/i18n";
import { isAdmin, isClient, isProfessional } from "@/lib/auth/roles";
import { landingJsonLd } from "@/lib/seo";
import { JsonLd } from "@/components/json-ld";
import { siteUrl } from "@/lib/site";

function Landing({ lang }: { lang: Locale }) {
  const m = getMessages(lang);
  return (
    <>
      <JsonLd data={landingJsonLd(lang, localeNames[lang].html, { brand: m.common.brand, ...m.meta }, siteUrl)} />
      <a className="skip-link" href="#main">
        {m.common.skipToContent}
      </a>
      <SiteHeader m={m.nav} brand={m.common.brand} lang={lang} />
      <main id="main">
        <Hero m={m.hero} lang={lang} />
        <AudienceBar m={m.audience} />
        <Categories m={m.categories} lang={lang} />
        <ValueProp m={m.value} />
        <SpecialistCatalog m={m.catalog} />
        <Stats m={m.stats} />
        <Faq m={m.faq} />
        <Roles m={m.roles} lang={lang} />
        <CtaBand m={m.cta} lang={lang} />
      </main>
      <SiteFooter m={m.footer} brand={m.common.brand} lang={lang} langLabel={m.nav.langLabel} />
    </>
  );
}

/**
 * Home page: signed-in users land on the specialist catalog, visitors (and signed-out users) see the landing.
 * The session is read per request, so this lives behind Suspense.
 */
async function Home({ lang, searchParams }: { lang: Locale; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser().catch(() => null);
  if (!user) return <Landing lang={lang} />;
  // Administrators start on the dashboard (ADR 0003).
  if (isAdmin(user)) redirect(`/${lang}/admin`);
  // Professionals start on the week of their lessons; if they also look for a specialist, the catalog is at /specialists.
  if (isProfessional(user)) return <SpecialistHome lang={lang} user={user} />;
  // Parents see their child's lessons above the catalog (nothing while there are none).
  const before = isClient(user) ? <ParentLessons lang={lang} m={getMessages(lang)} user={user} /> : null;
  return <CatalogView lang={lang} user={user} query={await searchParams} base={`/${lang}`} before={before} />;
}

export default async function Page({ params, searchParams }: PageProps<"/[lang]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return (
    <Suspense fallback={null}>
      <Home lang={lang} searchParams={searchParams} />
    </Suspense>
  );
}
