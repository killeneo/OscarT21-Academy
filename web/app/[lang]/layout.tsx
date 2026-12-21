import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Manrope, Unbounded } from "next/font/google";
import { A11yPanel } from "@/components/a11y-panel";
import { BetaBanner } from "@/components/beta-banner";
import { defaultLocale, getMessages, hasLocale, localeNames, locales } from "@/lib/i18n";
import { siteUrl } from "@/lib/site";
import "../globals.css";

const googleVerification = process.env.GOOGLE_SITE_VERIFICATION?.trim();

// Manrope is a modern geometric sans with Cyrillic; latin-ext covers Uzbek Latin letters.
const manrope = Manrope({
  variable: "--font-manrope",
  subsets: ["cyrillic", "cyrillic-ext", "latin", "latin-ext"],
  display: "swap",
});

// Unbounded: premium wide display face, used only for the AYRA wordmark (see .wordmark in globals.css).
// Body text and headings stay on Manrope for readability.
const unbounded = Unbounded({
  variable: "--font-unbounded",
  subsets: ["cyrillic", "cyrillic-ext", "latin", "latin-ext"],
  display: "swap",
});

// Only /ru, /uz, /en are generated; any other segment fails hasLocale() and returns 404.
export function generateStaticParams() {
  return locales.map((lang) => ({ lang }));
}

export async function generateMetadata({ params }: LayoutProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return {
    metadataBase: new URL(siteUrl),
    title: m.meta.title,
    description: m.meta.description,
    // Search shows the site once: only the default-language home page is indexed. The other language versions
    // work as usual (the language switcher links to them) but ask not to be indexed, so a search for the site
    // does not list one result per language. Pages below set their own `robots` and override this.
    ...(lang === defaultLocale
      ? { alternates: { canonical: `/${lang}` } }
      : { robots: { index: false, follow: true } }),
    openGraph: {
      title: m.meta.title,
      description: m.meta.description,
      url: `/${lang}`,
      locale: localeNames[lang].og,
      // Both Uzbek scripts map to uz_UZ, so the list is de-duplicated (and never repeats the page's own locale).
      alternateLocale: [...new Set(locales.map((l) => localeNames[l].og))].filter((og) => og !== localeNames[lang].og),
      siteName: m.common.brand,
      type: "website",
    },
    twitter: { card: "summary_large_image" },
    // Google Search Console ownership check (HTML tag method); the code comes from Search Console, not a secret.
    ...(googleVerification ? { verification: { google: googleVerification } } : {}),
  };
}

export default async function RootLayout({ children, params }: LayoutProps<"/[lang]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return (
    <html lang={localeNames[lang].html} className={`${manrope.variable} ${unbounded.variable}`} suppressHydrationWarning>
      <head>
        {/* Applies the visitor's saved display settings before first paint (no flash). Reads only localStorage. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              'try{var s=JSON.parse(localStorage.getItem("a11y")||"{}"),d=document.documentElement;if(s.text==="large"||s.text==="xlarge")d.setAttribute("data-text",s.text);if(s.contrast==="high"||s.contrast==="dark")d.setAttribute("data-contrast",s.contrast);if(s.motion===true)d.setAttribute("data-motion","reduce");if(s.links===true)d.setAttribute("data-links","underline");if(localStorage.getItem("betaBannerClosed:v1"))d.setAttribute("data-beta-banner","closed")}catch(e){}',
          }}
        />
      </head>
      <body>
        <BetaBanner m={getMessages(lang).beta} />
        {children}
        <A11yPanel m={getMessages(lang).a11y} speechLang={localeNames[lang].html} />
      </body>
    </html>
  );
}
