import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DocumentTicketPage } from "@/components/moderation-document-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

// Per-user, per-ticket page: rendered on request (opening it is recorded in the document access log).
export const instant = false;

// Staff only; no names in the title before the session check.
export async function generateMetadata({ params }: PageProps<"/[lang]/moderation/documents/[id]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.moderation.tickets.ticketTitle} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

export default async function Page({ params }: PageProps<"/[lang]/moderation/documents/[id]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <DocumentTicketPage lang={lang} id={params.then((p) => p.id)} />;
}
