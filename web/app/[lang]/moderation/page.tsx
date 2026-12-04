import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ModerationQueuePage } from "@/components/moderation-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/moderation">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.moderation.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params, searchParams }: PageProps<"/[lang]/moderation">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <ModerationQueuePage lang={lang} searchParams={searchParams} />;
}
