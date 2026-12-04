import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DiaryIndexPage } from "@/components/diary/diary-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

export const instant = false;

export async function generateMetadata({ params }: PageProps<"/[lang]/diary">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.diary.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params }: PageProps<"/[lang]/diary">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <DiaryIndexPage lang={lang} />;
}
