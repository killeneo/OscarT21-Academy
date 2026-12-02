import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MyComplaintsPage } from "@/components/complaints-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/complaints">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.complaints.mine.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params, searchParams }: PageProps<"/[lang]/complaints">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <MyComplaintsPage lang={lang} searchParams={searchParams} />;
}
