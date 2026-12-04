import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RequestDetailPage } from "@/components/request-detail-page";
import { getMessages, hasLocale } from "@/lib/i18n";

// Per-user, per-request page: rendered on request (the layout reads the path in a client component).
export const instant = false;

export async function generateMetadata({ params }: PageProps<"/[lang]/requests/[id]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.chat.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params }: PageProps<"/[lang]/requests/[id]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <RequestDetailPage lang={lang} id={params.then((p) => p.id)} />;
}
