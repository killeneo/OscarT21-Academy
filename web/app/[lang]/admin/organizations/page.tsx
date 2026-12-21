import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminOrganizationsPage } from "@/components/admin-dashboard";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/admin/organizations">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.admin.panel.items.organizations} — ${m.admin.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

/** All organizations; the role is checked there (administrators only, 404 for others). */
export default async function Page({ params, searchParams }: PageProps<"/[lang]/admin/organizations">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <AdminOrganizationsPage lang={lang} searchParams={searchParams} />;
}
