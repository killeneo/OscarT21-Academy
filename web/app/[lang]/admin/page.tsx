import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminDashboardPage } from "@/components/admin-dashboard";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/admin">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.admin.panel.items.home} — ${m.admin.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

/** The administration starts with the dashboard; the role is checked there (administrators only, 404 for others). */
export default async function Page({ params, searchParams }: PageProps<"/[lang]/admin">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <AdminDashboardPage lang={lang} searchParams={searchParams} />;
}
