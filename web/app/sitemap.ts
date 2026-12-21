import type { MetadataRoute } from "next";
import { defaultLocale } from "@/lib/i18n";
import { siteUrl } from "@/lib/site";

// Only the default-language home page: the other language versions are `noindex` (see app/[lang]/layout.tsx),
// so a search for the site shows one result, not one per language.
// lastModified is omitted on purpose: a build-time date would be misleading without real content dates.
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${siteUrl}/${defaultLocale}`, changeFrequency: "weekly", priority: 1 }];
}
