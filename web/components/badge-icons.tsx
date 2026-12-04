import type { ReactNode, SVGProps } from "react";

// Profile badge icons (ADR 0012). Own line drawings in currentColor, so they follow the contrast themes. Always
// decorative: the badge's name is the visible text next to the icon. "invisible" is a neutral dashed figure (not the
// trademarked sunflower).

const PATHS: Record<string, ReactNode> = {
  // Features and needs
  mobility: (
    <>
      <circle cx="11" cy="4" r="1.8" />
      <path d="M11 7.5V13h5.5l2.5 5.5" />
      <path d="M8 10.2a5.6 5.6 0 1 0 7.8 7.3" />
    </>
  ),
  hearing: (
    <>
      <path d="M7 9a5 5 0 0 1 10 0c0 3.2-3 4.2-3 7a3 3 0 0 1-5.6 1.5" />
      <path d="M10 9a2 2 0 0 1 4 0" />
      <path d="M4 4l16 16" />
    </>
  ),
  vision: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
      <path d="M4 20 20 4" />
    </>
  ),
  intellectual: (
    <>
      <path d="M14.5 21v-3h2.2a2 2 0 0 0 2-2v-2.3l1.8-.7-1.8-3.2A7.2 7.2 0 1 0 6.5 15.8V21" />
      <path d="M9.5 9.5a2 2 0 0 1 3.5-1.2 2 2 0 0 1 2.5 2.4M11 12.5h2.5" />
    </>
  ),
  autism: <path d="M12 12c-2-2.7-3.6-4-5.5-4a4 4 0 0 0 0 8c1.9 0 3.5-1.3 5.5-4s3.6-4 5.5-4a4 4 0 0 1 0 8c-1.9 0-3.5-1.3-5.5-4Z" />,
  cerebral_palsy: (
    <>
      <path d="M12 5.5a3 3 0 0 0-5.3 1.2A3 3 0 0 0 4.8 11a3 3 0 0 0 1 4.6A3.2 3.2 0 0 0 10 19a2 2 0 0 0 2-1.5Z" />
      <path d="M12 5.5a3 3 0 0 1 5.3 1.2 3 3 0 0 1 1.9 4.3 3 3 0 0 1-1 4.6A3.2 3.2 0 0 1 14 19a2 2 0 0 1-2-1.5" />
      <path d="M9 10.5h1.5M14.5 13.5H13" />
    </>
  ),
  speech: (
    <>
      <path d="M4 5.5h16v10H10l-4.5 3.5v-3.5H4Z" />
      <path d="M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01" strokeWidth="2.6" />
    </>
  ),
  invisible: (
    <>
      <circle cx="12" cy="6" r="2.6" strokeDasharray="2 2" />
      <path d="M6 20.5v-3.5a6 6 0 0 1 12 0v3.5" strokeDasharray="2.4 2.2" />
    </>
  ),
  // Ways of communicating
  oral: (
    <>
      <path d="M3 4.5h11v7.5H8l-3 2.5V12H3Z" />
      <path d="M17 8.5h4v7.5h-2v2.5l-3-2.5h-5v-1.5" />
    </>
  ),
  sign: (
    <path d="M8 12V6.5a1.4 1.4 0 0 1 2.8 0V11M10.8 10.5V5a1.4 1.4 0 0 1 2.8 0v5.5M13.6 10.5V6.2a1.4 1.4 0 0 1 2.8 0v5M16.4 11V9a1.4 1.4 0 0 1 2.8 0v4.5a7 7 0 0 1-7 7h-.4a6 6 0 0 1-4.7-2.3l-2.8-3.5a1.5 1.5 0 0 1 2.3-1.9L8 14.5" />
  ),
  captions: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M10.5 10a2.2 2.2 0 1 0 0 4M16.5 10a2.2 2.2 0 1 0 0 4" />
    </>
  ),
  braille: (
    <g fill="currentColor" stroke="none">
      <circle cx="8.5" cy="5.5" r="1.9" />
      <circle cx="15.5" cy="5.5" r="1.9" />
      <circle cx="8.5" cy="12" r="1.9" />
      <circle cx="15.5" cy="12" r="1.9" />
      <circle cx="8.5" cy="18.5" r="1.9" />
      <circle cx="15.5" cy="18.5" r="1.9" />
    </g>
  ),
  aac: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M6.5 7.5h4v3.5h-4ZM13.5 7.5h4v3.5h-4ZM6.5 13.5h4V17h-4ZM13.5 13.5h4V17h-4Z" />
    </>
  ),
  // Professional roles
  tutor: (
    <>
      <path d="M2 9.5 12 5l10 4.5-10 4.5Z" />
      <path d="M6 11.3v4.2c0 1.4 2.7 2.8 6 2.8s6-1.4 6-2.8v-4.2M22 9.5v5" />
    </>
  ),
  expert: (
    <>
      <circle cx="12" cy="9" r="6" />
      <path d="m12 6.2 1 2 2.1.3-1.5 1.5.4 2.1-2-1-2 1 .4-2.1L8.9 8.5l2.1-.3Z" />
      <path d="m8.5 14 -1.5 7 5-2.5 5 2.5-1.5-7" />
    </>
  ),
  mentor: (
    <>
      <circle cx="8.5" cy="7.5" r="3" />
      <circle cx="16.5" cy="9" r="2.5" />
      <path d="M2.5 19.5v-1a6 6 0 0 1 12 0v1M14.5 14a4.5 4.5 0 0 1 7 3.7v1.8" />
    </>
  ),
  specialist: (
    <>
      <rect x="3" y="7.5" width="18" height="12.5" rx="2.5" />
      <path d="M9 7.5V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5v2M3 13h18" />
    </>
  ),
  volunteer: (
    <>
      <path d="M2.5 15.5h3.5l4 2h5a1.8 1.8 0 0 0 0-3.6h-3.5M6 21v-5.5M15 14l4.3-2a1.6 1.6 0 0 1 1.9 2.5L16 20H6" />
      <path d="M14 10V6M14 7c0-2 1.6-3.2 3.8-3.2 0 2-1.6 3.2-3.8 3.2ZM14 8c0-2-1.6-3.2-3.8-3.2 0 2 1.6 3.2 3.8 3.2Z" />
    </>
  ),
};

export function BadgeIcon({ slug, ...props }: { slug: string } & SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable={false} {...props}>
      {PATHS[slug] ?? null}
    </svg>
  );
}
