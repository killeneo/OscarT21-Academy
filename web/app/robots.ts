import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

// Pages are crawlable; private pages carry `noindex` (and need sign-in), which crawlers can only see if they may
// fetch the page, so they are not listed here. The API is not for crawlers. robots.txt is not access control:
// every server-side check stays.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: "/api/",
    },
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  };
}
