import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DocumentQueuePage } from "@/components/moderation-document-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/moderation/documents">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.moderation.tickets.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params, searchParams }: PageProps<"/[lang]/moderation/documents">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <DocumentQueuePage lang={lang} searchParams={searchParams} />;
}
