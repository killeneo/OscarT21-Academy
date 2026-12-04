import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DiarySeriesPage } from "@/components/diary/diary-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

export const instant = false;

export async function generateMetadata({ params }: PageProps<"/[lang]/diary/[seriesId]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.diary.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params }: PageProps<"/[lang]/diary/[seriesId]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <DiarySeriesPage lang={lang} id={params.then((p) => p.seriesId)} />;
}
