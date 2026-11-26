import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OrganizationsCatalogPage } from "@/components/organization-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/organizations">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.organizations.catalogTitle} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params, searchParams }: PageProps<"/[lang]/organizations">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <OrganizationsCatalogPage lang={lang} searchParams={searchParams} />;
}
