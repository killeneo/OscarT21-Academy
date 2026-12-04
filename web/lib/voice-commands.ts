// Pure helpers for voice control (no DOM), so the matching rules can be unit-tested. Run: npm test

export type VoiceCommands = {
  down: readonly string[];
  up: readonly string[];
  top: readonly string[];
  bottom: readonly string[];
  back: readonly string[];
  forward: readonly string[];
  stop: readonly string[];
  done: readonly string[];
  click: readonly string[];
  /** Read the options of an open list aloud. */
  read: readonly string[];
  /** Close an open list without choosing. */
  close: readonly string[];
  /** Filler words around a list item number: "номер 3", "пункт три". */
  option: readonly string[];
  /** Number words; index 0 is 1. Alternatives are separated by "|": "три|третий|третья". */
  numbers: readonly string[];
};

export type VoiceAction = "stop" | "down" | "up" | "top" | "bottom" | "back" | "forward" | "done" | "read" | "close";

/** Lower-case, ё→е, punctuation removed, single spaces: speech engines add commas, capitals and full stops. */
export const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Whole-phrase match against the command lists ("вниз" scrolls, "вниз страницы" goes to the bottom). */
export function matchAction(raw: string, c: VoiceCommands): VoiceAction | null {
  const t = norm(raw);
  if (!t) return null;
  const is = (list: readonly string[]) => list.some((p) => norm(p) === t);
  const order: VoiceAction[] = ["stop", "down", "up", "top", "back", "forward", "bottom", "done", "read", "close"];
  return order.find((a) => is(c[a])) ?? null;
}

/** "нажми Войти" → "войти": drops a leading click verb from the command list. */
export function stripClickVerb(raw: string, verbs: readonly string[]): string {
  let q = norm(raw);
  for (const verb of verbs) {
    const v = norm(verb);
    if (v && q.startsWith(`${v} `)) q = q.slice(v.length + 1);
  }
  return q;
}

export type Candidate<T> = { item: T; name: string };

/**
 * Chooses the control to click. An exact name always wins. A partial match needs at least 3 letters and must be
 * unambiguous in its best form (shortest name wins, a tie is refused) so a short word never clicks the wrong
 * button, e.g. "вход" must not pick one of two different "вход …" buttons at random.
 */
export function pickTarget<T>(named: readonly Candidate<T>[], query: string): T | null {
  if (!query) return null;
  const exact = named.find((x) => x.name === query);
  if (exact) return exact.item;
  if (query.length < 3) return null;
  const partial = named.filter((x) => x.name.includes(query)).sort((a, b) => a.name.length - b.name.length);
  if (partial.length === 0) return null;
  if (partial.length > 1 && partial[0].name.length === partial[1].name.length) return null;
  return partial[0].item;
}

/**
 * "3", "номер 3", "пункт три", "третий" → 3. Returns null when the phrase is not just a number (1–999),
 * so "3 класс" stays a name to match against the list items.
 */
export function parseNumber(raw: string, numbers: readonly string[], fillers: readonly string[]): number | null {
  const skip = new Set(fillers.map(norm));
  const rest = norm(raw)
    .split(" ")
    .filter((w) => w && !skip.has(w))
    .join(" ");
  if (!rest) return null;
  if (/^\d{1,3}$/.test(rest)) return Number(rest);
  const i = numbers.findIndex((alts) => alts.split("|").some((a) => norm(a) === rest));
  return i === -1 ? null : i + 1;
}

// ---- English spelling for e-mail and password fields ----

/** Phrases that act on the field instead of being typed (English, since these fields are dictated in English). */
export type SpellCommand = "delete" | "clear" | "next" | "done" | "stop";
const SPELL_COMMANDS: Record<SpellCommand, readonly string[]> = {
  delete: ["delete", "backspace", "erase", "remove", "delete last", "undo"],
  clear: ["clear", "clear all", "clear field", "delete all", "erase all"],
  next: ["next", "next field", "tab"],
  done: ["done", "finish", "finished", "enter"],
  stop: ["stop", "stop listening", "voice off"],
};

export function matchSpellCommand(raw: string): SpellCommand | null {
  const t = norm(raw);
  for (const [cmd, list] of Object.entries(SPELL_COMMANDS) as [SpellCommand, readonly string[]][]) {
    if (list.includes(t)) return cmd;
  }
  return null;
}

const DIGITS: Record<string, string> = {
  zero: "0", oh: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9",
};
/** Spoken symbol names, longest first so "at sign" wins over "at". */
const SYMBOLS: readonly [string, string][] = [
  ["exclamation mark", "!"], ["exclamation point", "!"], ["question mark", "?"], ["full stop", "."], ["at sign", "@"],
  ["at", "@"], ["dot", "."], ["period", "."], ["point", "."], ["underscore", "_"], ["dash", "-"], ["hyphen", "-"],
  ["minus", "-"], ["plus", "+"], ["exclamation", "!"], ["hash", "#"], ["hashtag", "#"], ["pound", "#"], ["dollar", "$"],
  ["percent", "%"], ["ampersand", "&"], ["star", "*"], ["asterisk", "*"], ["equals", "="], ["slash", "/"], ["space", " "],
];
const CAPS = new Set(["capital", "uppercase", "upper", "cap", "big"]);
const REPEAT: Record<string, number> = { double: 2, triple: 3 };
const EMAIL_CHARS = /[^a-z0-9@._+-]/g;
const PASSWORD_CHARS = /[^a-z0-9@._+\-!?#$%&*=/]/g;

/**
 * Turns spelled English speech into the characters of an e-mail address or password:
 * "john dot smith at gmail dot com" → "john.smith@gmail.com", "capital a b one two" → "Ab12".
 * Letters are lower case unless preceded by "capital"; "double o" → "oo". Spaces between words are dropped
 * (say "space" for a space in a password; e-mail addresses never contain one).
 */
export function spokenToText(raw: string, kind: "email" | "password"): string {
  const words = raw.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const allowed = kind === "email" ? EMAIL_CHARS : PASSWORD_CHARS;
  let out = "";
  let caps = false;
  let times = 1;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (CAPS.has(w) && i + 1 < words.length) {
      caps = true;
      continue;
    }
    if (REPEAT[w] && i + 1 < words.length) {
      times = REPEAT[w];
      continue;
    }
    let piece: string | null = null;
    const sym = SYMBOLS.find(([name]) => {
      const parts = name.split(" ");
      return parts.every((p, k) => words[i + k] === p);
    });
    if (sym) {
      piece = sym[1] === " " && kind === "email" ? "" : sym[1];
      i += sym[0].split(" ").length - 1;
    } else if (DIGITS[w]) {
      piece = DIGITS[w];
    } else {
      piece = w.replace(allowed, "");
    }
    if (caps) piece = piece.charAt(0).toUpperCase() + piece.slice(1);
    out += piece.repeat(times);
    caps = false;
    times = 1;
  }
  return out;
}

/** Modes a ?hands= link may switch on. Unknown words are ignored; a link never switches anything off. */
export type HandsLinkPatch = Partial<{ voice: true; dwell: true; ctrl: true; large: true }>;
const HANDS_LINK_MODES = ["voice", "dwell", "ctrl", "large"] as const;

/** "voice,dwell" → { voice: true, dwell: true }. Accepts commas, spaces or "+" between words, any case. */
export function parseHandsParam(raw: string): HandsLinkPatch {
  const words = new Set(raw.toLowerCase().split(/[\s,+]+/).filter(Boolean));
  const patch: HandsLinkPatch = {};
  for (const mode of HANDS_LINK_MODES) if (words.has(mode)) patch[mode] = true;
  return patch;
}
