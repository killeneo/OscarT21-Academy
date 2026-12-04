import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RequestsPage } from "@/components/requests-page";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/requests">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.requests.nav} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params }: PageProps<"/[lang]/requests">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <RequestsPage lang={lang} />;
}
