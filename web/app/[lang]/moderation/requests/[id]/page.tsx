import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ModerationChatPage } from "@/components/moderation-chat-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

// Per-user, per-request page: rendered on request (the layout reads the path in a client component).
export const instant = false;

export async function generateMetadata({ params }: PageProps<"/[lang]/moderation/requests/[id]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.chat.moderation.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params, searchParams }: PageProps<"/[lang]/moderation/requests/[id]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <ModerationChatPage lang={lang} id={params.then((p) => p.id)} searchParams={searchParams} />;
}
