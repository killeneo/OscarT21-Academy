import type { NextConfig } from "next";

const dev = process.env.NODE_ENV !== "production";

/**
 * Development only: localhost and 127.0.0.1 are different sites to a browser (separate cookies), so signing in on one
 * and opening an e-mailed link that points to the other looks like being signed out. Every loopback address other
 * than the one in NEXT_PUBLIC_SITE_URL is redirected to it, so the session and the mailed links share one host.
 */
function loopbackRedirects() {
  if (!dev) return [];
  let site: URL;
  try {
    site = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "");
  } catch {
    return [];
  }
  if (site.hostname !== "localhost" && site.hostname !== "127.0.0.1") return [];
  return [
    {
      source: "/:path*",
      has: [{ type: "host" as const, value: "(?:localhost|127\\.0\\.0\\.1)" }],
      // Fixed patterns: the hostname is one of the two checked above, so nothing from the environment enters the regex.
      missing: [{ type: "host" as const, value: site.hostname === "localhost" ? "localhost" : "127\\.0\\.0\\.1" }],
      destination: `${site.origin}/:path*`,
      permanent: false,
    },
  ];
}

function siteHost(): string[] {
  try {
    const host = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "").hostname;
    return host && host !== "localhost" ? [host] : [];
  } catch {
    return [];
  }
}

/**
 * Content-Security-Policy. Next.js emits small inline bootstrap scripts, and pages are statically rendered, so a
 * per-request nonce is not possible: 'unsafe-inline' is kept for scripts. The policy still blocks the things
 * that matter most: foreign script hosts, plugins (object-src), clickjacking (frame-ancestors), <base> hijacking
 * and form posts to other sites (Google's sign-in page is the one allowed form redirect).
 * No third-party script runs on regular pages. Telegram's login widget (script, iframe, popup) is allowed only on
 * /[lang]/telegram, a page without password fields. Dev needs eval + websockets for hot reload.
 */
function buildCsp({ telegram }: { telegram: boolean }) {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${telegram ? " https://telegram.org" : ""}${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${telegram ? " https://telegram.org https://t.me" : ""}`,
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    `frame-src ${telegram ? "https://oauth.telegram.org" : "'none'"}`,
    "object-src 'none'",
    "base-uri 'self'",
    // The Google sign-up form posts to our own route, which redirects to Google; form-action also covers that hop.
    "form-action 'self' https://accounts.google.com",
    "frame-ancestors 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

const securityHeaders = [
  { key: "Content-Security-Policy", value: buildCsp({ telegram: false }) },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // Docker image (web/Dockerfile) sets NEXT_OUTPUT=standalone: a self-contained server.js with only the traced
  // node_modules. Left off otherwise, so `next start` and Vercel keep working as before.
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" as const } : {}),
  // Dev only: lets the site be opened from a phone or another PC on the home network; without this the
  // dev server blocks its own scripts for such hosts and the page never becomes interactive.
  // The host of NEXT_PUBLIC_SITE_URL is allowed too, so an HTTPS tunnel (needed for Telegram's login widget) works.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "*.local", ...siteHost()],
  // Every language has its own page; the bare root goes to the default locale.
  async redirects() {
    return [{ source: "/", destination: "/ru", permanent: false }, ...loopbackRedirects()];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Later entries override earlier ones for the same header key.
      {
        source: "/:lang/telegram",
        headers: [
          { key: "Content-Security-Policy", value: buildCsp({ telegram: true }) },
          // The Telegram login popup must be able to talk back to this window.
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
        ],
      },
      // Uploaded qualification documents: even if a browser renders one instead of downloading it, nothing in it may
      // run (no scripts, no forms, own origin).
      {
        source: "/api/verification/documents/:id",
        headers: [{ key: "Content-Security-Policy", value: "sandbox; default-src 'none'; frame-ancestors 'none'" }],
      },
      // Chat attachments: the same rule.
      {
        source: "/api/requests/:id/attachments/:attachmentId",
        headers: [{ key: "Content-Security-Policy", value: "sandbox; default-src 'none'; frame-ancestors 'none'" }],
      },
    ];
  },
};

export default nextConfig;
