import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OrganizationCabinetPage } from "@/components/organization-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/organization">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.organizations.cabinetTitle} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params }: PageProps<"/[lang]/organization">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <OrganizationCabinetPage lang={lang} />;
}
