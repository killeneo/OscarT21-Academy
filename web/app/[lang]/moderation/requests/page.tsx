import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ModerationChatListPage } from "@/components/moderation-chat-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/moderation/requests">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.chat.moderation.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params, searchParams }: PageProps<"/[lang]/moderation/requests">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <ModerationChatListPage lang={lang} searchParams={searchParams} />;
}
