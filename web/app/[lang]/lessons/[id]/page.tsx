import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LessonSeriesPage } from "@/components/lesson-series-page";
import { getMessages, hasLocale } from "@/lib/i18n";

// Per-user page of one lesson series (the student card for the specialist): rendered on request.
export const instant = false;

export async function generateMetadata({ params }: PageProps<"/[lang]/lessons/[id]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.lessons.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params }: PageProps<"/[lang]/lessons/[id]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <LessonSeriesPage lang={lang} id={params.then((p) => p.id)} />;
}
