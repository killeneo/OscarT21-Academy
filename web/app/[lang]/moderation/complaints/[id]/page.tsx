import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StaffComplaintPage } from "@/components/complaints-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

// Per-user, per-complaint page: rendered on request (it records the view in the audit log).
export const instant = false;

export async function generateMetadata({ params }: PageProps<"/[lang]/moderation/complaints/[id]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.complaints.staff.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params }: PageProps<"/[lang]/moderation/complaints/[id]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <StaffComplaintPage lang={lang} id={params.then((p) => p.id)} />;
}
