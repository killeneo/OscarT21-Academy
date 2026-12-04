// Accessibility panel settings (pure, no imports: unit-tested with node --test). Saved in localStorage for everyone
// and, for a signed-in user, in users.a11y_prefs so they follow the user to other devices (ADR 0011).

export type A11yPrefs = { text: "normal" | "large" | "xlarge"; contrast: "normal" | "high" | "dark"; motion: boolean; links: boolean };
export const A11Y_DEFAULTS: A11yPrefs = { text: "normal", contrast: "normal", motion: false, links: false };

/** Lenient read (stored values): anything unknown falls back to the default. */
export function readA11y(raw: unknown): A11yPrefs {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    text: r.text === "large" || r.text === "xlarge" ? r.text : "normal",
    contrast: r.contrast === "high" || r.contrast === "dark" ? r.contrast : "normal",
    motion: r.motion === true,
    links: r.links === true,
  };
}

/** Strict parse (request bodies): exactly the four known fields with known values, or null. */
export function parseA11y(raw: unknown): A11yPrefs | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const keys = Object.keys(r);
  if (keys.length !== 4 || !["text", "contrast", "motion", "links"].every((k) => keys.includes(k))) return null;
  if (!["normal", "large", "xlarge"].includes(r.text as string)) return null;
  if (!["normal", "high", "dark"].includes(r.contrast as string)) return null;
  if (typeof r.motion !== "boolean" || typeof r.links !== "boolean") return null;
  return readA11y(r);
}
