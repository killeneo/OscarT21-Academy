import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminUsersPage } from "@/components/admin-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/admin/users">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.admin.tabs.users} — ${m.admin.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params, searchParams }: PageProps<"/[lang]/admin/users">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <AdminUsersPage lang={lang} searchParams={searchParams} />;
}
