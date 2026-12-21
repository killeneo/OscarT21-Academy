// Search-engine setup: structured data, the share image's text, and what robots.txt and the sitemap expose.
// Run: npm test (the HTTP checks need a running server at BASE_URL, like tests/security.test.mjs).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { jsonLdScript, landingJsonLd, titleTagline } from "../lib/seo.ts";
import { en } from "../lib/i18n/en.ts";
import { kaa } from "../lib/i18n/kaa.ts";
import { kk } from "../lib/i18n/kk.ts";
import { ky } from "../lib/i18n/ky.ts";
import { ru } from "../lib/i18n/ru.ts";
import { uzCyrl } from "../lib/i18n/uz-cyrl.ts";
import { uz } from "../lib/i18n/uz.ts";

const LOCALES = { ru, uz, "uz-cyrl": uzCyrl, kaa, ky, kk, en };
const BASE = process.env.BASE_URL ?? "http://localhost:3000";

test("landing structured data names the organization and the website", () => {
  const data = landingJsonLd("ru", "ru", { brand: "AYRA", ...ru.meta }, "https://example.org");
  const [org, site] = data["@graph"];
  assert.equal(org["@type"], "Organization");
  assert.equal(org.logo, "https://example.org/logo-ayra.png");
  assert.equal(site["@type"], "WebSite");
  assert.equal(site.url, "https://example.org/ru");
  assert.equal(site.inLanguage, "ru");
  assert.deepEqual(site.publisher, { "@id": org["@id"] });
});

test("structured data cannot close its script element", () => {
  const out = jsonLdScript({ name: "</script><script>alert(1)</script>" });
  assert.ok(!out.includes("<"));
  assert.equal(JSON.parse(out).name, "</script><script>alert(1)</script>");
});

test("the share image tagline is the title without the brand", () => {
  assert.equal(titleTagline("AYRA — обучение", "AYRA"), "обучение");
  assert.equal(titleTagline("Something else", "AYRA"), "Something else");
});

/** Code points the font has (cmap formats 4 and 12). */
function fontCodePoints(path) {
  const b = readFileSync(path);
  let cmap;
  for (let i = 0; i < b.readUInt16BE(4); i++) {
    const o = 12 + 16 * i;
    if (b.toString("ascii", o, o + 4) === "cmap") cmap = b.readUInt32BE(o + 8);
  }
  const has = new Set();
  for (let i = 0; i < b.readUInt16BE(cmap + 2); i++) {
    const off = cmap + b.readUInt32BE(cmap + 8 + 8 * i);
    const fmt = b.readUInt16BE(off);
    if (fmt === 4) {
      const segs = b.readUInt16BE(off + 6) / 2;
      for (let s = 0; s < segs; s++) {
        const end = b.readUInt16BE(off + 14 + 2 * s);
        for (let c = b.readUInt16BE(off + 16 + 2 * segs + 2 * s); c <= end; c++) has.add(c);
      }
    } else if (fmt === 12) {
      for (let g = 0; g < b.readUInt32BE(off + 12); g++) {
        const end = b.readUInt32BE(off + 20 + 12 * g);
        for (let c = b.readUInt32BE(off + 16 + 12 * g); c <= end; c++) has.add(c);
      }
    }
  }
  return has;
}

test("every language's share image text can be drawn with the built-in font", () => {
  // Otherwise the image renderer fetches a font from the internet at build time.
  const has = fontCodePoints("node_modules/next/dist/compiled/@vercel/og/Geist-Regular.ttf");
  for (const [loc, m] of Object.entries(LOCALES)) {
    const text = m.common.brand + titleTagline(m.meta.title, m.common.brand);
    const missing = [...text].filter((ch) => !has.has(ch.codePointAt(0)));
    assert.deepEqual(missing, [], `${loc}: letters the font lacks`);
  }
});

let up = false;
try {
  up = (await fetch(`${BASE}/robots.txt`, { signal: AbortSignal.timeout(3000) })).ok;
} catch {
  up = false;
}

describe("crawler files (HTTP)", { skip: !up && "server not reachable" }, () => {
  test("robots.txt points to the sitemap and keeps crawlers out of the API", async () => {
    const body = await (await fetch(`${BASE}/robots.txt`)).text();
    assert.match(body, /Disallow: \/api\//);
    assert.match(body, /Sitemap: \S+\/sitemap\.xml/);
  });

  test("search shows the site once: only the Russian home page is in the sitemap and indexed", async () => {
    const body = await (await fetch(`${BASE}/sitemap.xml`)).text();
    const urls = [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((x) => new URL(x[1]).pathname);
    assert.deepEqual(urls, ["/ru"]);
    assert.doesNotMatch(body, /hreflang/);
    for (const l of Object.keys(LOCALES)) {
      const html = await (await fetch(`${BASE}/${l}`)).text();
      assert.doesNotMatch(html, /rel="alternate" hrefLang=/, `${l}: no language alternates`);
      if (l === "ru") {
        assert.match(html, /<link rel="canonical" href="[^"]*\/ru"\/>/);
        assert.doesNotMatch(html, /<meta name="robots"/);
      } else {
        assert.match(html, /<meta name="robots" content="noindex, follow"\/>/, `${l}: not indexed`);
        assert.doesNotMatch(html, /rel="canonical"/, `${l}: no canonical next to noindex`);
      }
    }
  });

  test("the home page has structured data and a share image; private pages stay out of the index", async () => {
    const html = await (await fetch(`${BASE}/ru`)).text();
    const ld = html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/);
    assert.ok(ld, "JSON-LD on the landing page");
    assert.equal(JSON.parse(ld[1])["@graph"][0]["@type"], "Organization");
    const og = html.match(/<meta property="og:image" content="([^"]+)"/);
    assert.ok(og, "og:image");
    const img = await fetch(new URL(new URL(og[1]).pathname + new URL(og[1]).search, BASE));
    assert.equal(img.status, 200);
    assert.equal(img.headers.get("content-type"), "image/png");

    const login = await (await fetch(`${BASE}/ru/login`)).text();
    assert.match(login, /<meta name="robots" content="noindex, nofollow"/);
  });
});
