import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OrgModerationQueuePage } from "@/components/moderation-org-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/moderation/organizations">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.organizations.moderation.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params, searchParams }: PageProps<"/[lang]/moderation/organizations">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <OrgModerationQueuePage lang={lang} searchParams={searchParams} />;
}
