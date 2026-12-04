import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ModerationCasePage } from "@/components/moderation-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

// Staff only; no names in the title before the session check.
export async function generateMetadata({ params }: PageProps<"/[lang]/moderation/[id]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.moderation.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

/** Runtime id segment, as for specialist profiles: the page may block, the gate runs in its Suspense part. */
export const instant = false;

export default async function Page({ params }: PageProps<"/[lang]/moderation/[id]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <ModerationCasePage lang={lang} id={params.then((p) => p.id)} />;
}
