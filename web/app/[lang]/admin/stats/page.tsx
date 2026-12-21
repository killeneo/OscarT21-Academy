import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminStatsPage } from "@/components/admin-dashboard";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/admin/stats">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.admin.panel.items.stats} — ${m.admin.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

/** Detailed statistics; the role is checked there (administrators only, 404 for others). */
export default async function Page({ params }: PageProps<"/[lang]/admin/stats">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <AdminStatsPage lang={lang} />;
}
