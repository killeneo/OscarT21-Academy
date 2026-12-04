import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuditPage } from "@/components/admin-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/admin/audit">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.admin.tabs.audit} — ${m.admin.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params, searchParams }: PageProps<"/[lang]/admin/audit">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <AdminAuditPage lang={lang} searchParams={searchParams} />;
}
