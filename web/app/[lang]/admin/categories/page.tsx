import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminCategoriesPage } from "@/components/admin-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/admin/categories">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.admin.tabs.categories} — ${m.admin.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params }: PageProps<"/[lang]/admin/categories">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <AdminCategoriesPage lang={lang} />;
}
