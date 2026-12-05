import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TokenPage } from "@/components/recovery-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

// The reset link carries a token (in the fragment; older links in the query): no indexing, no Referer.
export async function generateMetadata({ params }: PageProps<"/[lang]/reset-password">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m["recovery"]["resetTitle"]} — ${m.common.brand}`, robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default async function Page({ params }: PageProps<"/[lang]/reset-password">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <TokenPage lang={lang} kind="reset" />;
}
