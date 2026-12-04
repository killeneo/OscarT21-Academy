import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { VerificationPage } from "@/components/verification-page";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/verification">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.verification.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params }: PageProps<"/[lang]/verification">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <VerificationPage lang={lang} />;
}
