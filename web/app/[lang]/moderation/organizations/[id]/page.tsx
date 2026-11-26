import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OrgModerationCasePage } from "@/components/moderation-org-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: PageProps<"/[lang]/moderation/organizations/[id]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.organizations.moderation.title} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

/** Runtime id segment: the gate runs in the page's Suspense part. */
export const instant = false;

export default async function Page({ params }: PageProps<"/[lang]/moderation/organizations/[id]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <OrgModerationCasePage lang={lang} id={params.then((p) => p.id)} />;
}
