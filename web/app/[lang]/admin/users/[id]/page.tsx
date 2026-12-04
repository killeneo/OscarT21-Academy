import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminUserCardPage } from "@/components/admin-user-page";
import { getMessages, hasLocale } from "@/lib/i18n";

// Per-user page: rendered on request (it records the view in the audit log).
export const instant = false;

export async function generateMetadata({ params }: PageProps<"/[lang]/admin/users/[id]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.admin.userCard.title} — ${m.admin.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params }: PageProps<"/[lang]/admin/users/[id]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <AdminUserCardPage lang={lang} id={params.then((p) => p.id)} />;
}
