import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StaffComplaintsPage } from "@/components/complaints-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/moderation/complaints">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.complaints.staff.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params, searchParams }: PageProps<"/[lang]/moderation/complaints">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <StaffComplaintsPage lang={lang} searchParams={searchParams} />;
}
