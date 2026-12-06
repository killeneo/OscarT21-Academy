import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { getMessages, hasLocale, locales } from "@/lib/i18n";
import { titleTagline } from "@/lib/seo";

// The picture shown when a link to the site is shared (messengers, social networks) and in some search results.
// Rendered once per language at build time. The text uses the built-in Geist font, which has Latin and Cyrillic
// (tests/seo.test.mjs checks that every title can be drawn with it, so nothing is fetched from a font service).
export const alt = "AYRA";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export function generateStaticParams() {
  return locales.map((lang) => ({ lang }));
}

export default async function Image({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  const m = getMessages(hasLocale(lang) ? lang : "ru");
  const logo = await readFile(join(process.cwd(), "public", "logo-ayra.png"));
  const logoSrc = `data:image/png;base64,${logo.toString("base64")}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          background: "#f4f6f9",
          borderTop: "16px solid #1d4f9e",
          color: "#212a38",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 32 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain <img> only */}
          <img src={logoSrc} width={172} height={128} alt="" />
          <div style={{ fontSize: 96, fontWeight: 700, color: "#0f2a5c", letterSpacing: 4 }}>{m.common.brand}</div>
        </div>
        <div style={{ display: "flex", fontSize: 52, lineHeight: 1.2, maxWidth: 1000 }}>
          {titleTagline(m.meta.title, m.common.brand)}
        </div>
      </div>
    ),
    size,
  );
}
