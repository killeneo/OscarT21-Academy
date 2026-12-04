"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { Messages } from "@/lib/i18n";
import {
  matchAction,
  matchSpellCommand,
  norm,
  parseHandsParam,
  parseNumber,
  pickTarget,
  spokenToText,
  stripClickVerb,
} from "@/lib/voice-commands";
import styles from "./a11y-panel.module.css";

/**
 * Hands-free use: hover-to-click (head / eye trackers and mouth sticks act as a mouse), larger click areas
 * and voice control (click by name, scroll, go back, dictate into text fields).
 * Nothing here is on by default; every mode is switched on by the visitor and remembered on this device.
 */
type Delay = 1000 | 1500 | 2500;
type Hands = { dwell: boolean; delay: Delay; large: boolean; voice: boolean; ctrl: boolean };
const DEFAULTS: Hands = { dwell: false, delay: 1500, large: false, voice: false, ctrl: false };
const KEY = "a11yHands";

type Msgs = Messages["a11y"]["hands"];

// ---- tiny external store, shared by the always-mounted runtime and the controls inside the panel ----
let state: Hands = DEFAULTS;
let live = "";
let scan = "";
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

function applyAttr(h: Hands) {
  const d = document.documentElement;
  if (h.large) d.setAttribute("data-targets", "large");
  else d.removeAttribute("data-targets");
}

function loadOnce() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Hands>;
    state = {
      dwell: raw.dwell === true,
      delay: raw.delay === 1000 || raw.delay === 2500 ? raw.delay : 1500,
      large: raw.large === true,
      voice: raw.voice === true,
      ctrl: raw.ctrl === true,
    };
  } catch {
    state = DEFAULTS;
  }
  applyAttr(state);
  emit();
  fromLink();
}

/**
 * A bookmark such as /ru?hands=voice,dwell turns those modes on, so a helper can set it up once for someone who
 * cannot reach the settings at all. Only switches modes on; the parameter is then removed from the address.
 */
function fromLink() {
  try {
    const url = new URL(window.location.href);
    const raw = url.searchParams.get("hands");
    if (raw === null) return;
    const patch = parseHandsParam(raw);
    url.searchParams.delete("hands");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    if (Object.keys(patch).length) setHands(patch);
  } catch {
    // A malformed address or blocked history: nothing to switch on.
  }
}

function setHands(patch: Partial<Hands>) {
  state = { ...state, ...patch };
  applyAttr(state);
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage may be blocked: the modes still work for this visit.
  }
  emit();
}

function setLive(text: string) {
  live = text;
  emit();
}

function setScan(text: string) {
  scan = text;
  emit();
}

// ---- list picker: a numbered, readable copy of a native <select>, opened by voice, hover-to-click or single-key Ctrl ----
type PickerOption = { text: string; index: number };
type Picker = { el: HTMLSelectElement; name: string; options: PickerOption[]; current: number };
let picker: Picker | null = null;
let speaking = false;
let speakRun = 0;

function openPicker(el: HTMLSelectElement) {
  const options = Array.from(el.options)
    .filter((o) => !o.disabled && !o.hidden && !(o.parentElement instanceof HTMLOptGroupElement && o.parentElement.disabled))
    .map((o) => ({ text: o.text.replace(/\s+/g, " ").trim(), index: o.index }));
  if (!options.length) return;
  const name = accessibleName(el).replace(/\s+/g, " ").trim();
  picker = { el, name, options, current: el.selectedIndex };
  emit();
}

function stopSpeaking() {
  speakRun++;
  speaking = false;
  if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
}

function closePicker(returnFocus: boolean) {
  const p = picker;
  if (!p) return;
  stopSpeaking();
  picker = null;
  emit();
  if (returnFocus && p.el.isConnected) p.el.focus({ preventScroll: true });
}

/** Selects option n (0-based, in the picker's list) on the real <select> and tells React and the form about it. */
function choosePicker(i: number): string | null {
  const p = picker;
  const o = p?.options[i];
  if (!p || !o || !p.el.isConnected) return null;
  p.el.selectedIndex = o.index;
  p.el.dispatchEvent(new Event("input", { bubbles: true }));
  p.el.dispatchEvent(new Event("change", { bubbles: true }));
  closePicker(true);
  return o.text;
}

/**
 * Reads the list aloud. Voice commands heard while it speaks are ignored, so the reading itself can't pick an option.
 */
function speakPicker(lang: string) {
  const p = picker;
  if (!p || !("speechSynthesis" in window)) return;
  const synth = window.speechSynthesis;
  const base = lang.toLowerCase().split("-")[0];
  const voices = synth.getVoices();
  const voice =
    voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ?? voices.find((v) => v.lang.toLowerCase().startsWith(base)) ?? null;
  synth.cancel();
  const token = ++speakRun;
  const lines = [p.name, ...p.options.map((o, i) => `${i + 1}. ${o.text}`)].filter(Boolean);
  let i = 0;
  speaking = true;
  const next = () => {
    if (token !== speakRun) return;
    if (i >= lines.length) {
      // A short tail: the recogniser may still deliver the last words it heard from the speakers.
      window.setTimeout(() => token === speakRun && (speaking = false), 700);
      return;
    }
    const u = new SpeechSynthesisUtterance(lines[i++]);
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? lang;
    u.onend = next;
    u.onerror = next;
    synth.speak(u);
  };
  next();
}

const usePicker = () =>
  useSyncExternalStore(
    subscribe,
    () => picker,
    () => null,
  );

const useScan = () =>
  useSyncExternalStore(
    subscribe,
    () => scan,
    () => "",
  );
const useHands = () =>
  useSyncExternalStore(
    subscribe,
    () => state,
    () => DEFAULTS,
  );
const useLive = () =>
  useSyncExternalStore(
    subscribe,
    () => live,
    () => "",
  );

// ---- helpers ----
const POINTABLE =
  'a[href],button,summary,[role="button"],[role="link"],[role="tab"],input:not([type="hidden"]),select,textarea,label';
const TEXT_INPUT =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]):not([type="hidden"]),textarea,select';

/** Controls that answer hover-to-click even while the mode is off, and how long the pointer must rest on them. */
const ALWAYS_DWELL = "[data-dwell-always]";
const ALWAYS_DWELL_MS = 2000;

/** Controls the single-key Ctrl mode can step through, in page order. */
const STEPPABLE =
  'a[href],button,summary,[role="button"],[role="tab"],input:not([type="hidden"]),select,textarea,[tabindex]:not([tabindex="-1"])';

function isVisible(el: Element) {
  if (!(el instanceof HTMLElement)) return false;
  if (el.closest("[aria-hidden='true'],[hidden],[inert]")) return false;
  if ((el as HTMLButtonElement).disabled) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function accessibleName(el: Element): string {
  const h = el as HTMLElement;
  const labelled = h.getAttribute("aria-label");
  if (labelled) return labelled;
  if (h instanceof HTMLInputElement || h instanceof HTMLTextAreaElement || h instanceof HTMLSelectElement) {
    const l = h.labels?.[0]?.innerText;
    return l || (h as HTMLInputElement).placeholder || h.getAttribute("name") || "";
  }
  return h.innerText || h.getAttribute("title") || "";
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function activate(el: HTMLElement) {
  // A label of a drop-down list stands for the list itself.
  if (el instanceof HTMLLabelElement && el.control instanceof HTMLSelectElement) el = el.control;
  el.scrollIntoView({ block: "center" });
  if (el instanceof HTMLSelectElement) {
    el.focus({ preventScroll: true });
    openPicker(el);
    return;
  }
  if (el.matches(TEXT_INPUT)) el.focus();
  else el.click();
}

// Minimal typing for the (still prefixed) Web Speech recognition API.
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  /** On-device recognition (newer Chrome): the audio never leaves the device. */
  processLocally?: boolean;
  start(): void;
  abort(): void;
  onresult: ((e: { resultIndex?: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};
type LocalOptions = { langs: string[]; processLocally: true };
type RecognitionCtor = (new () => Recognition) & {
  available?: (o: LocalOptions) => Promise<string>;
  install?: (o: LocalOptions) => Promise<boolean>;
};

function recognitionCtor(): RecognitionCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

// ---- e-mail and password fields are spelled in English ----
const SPELL_LANG = "en-US";
type SpellKind = "email" | "password";
type VoiceMode = "ui" | SpellKind;

function spellKind(el: Element | null): SpellKind | null {
  if (!(el instanceof HTMLInputElement) || el.readOnly || el.disabled) return null;
  // A shown password (type="text") is still a password: its autocomplete token says so.
  if (el.type === "password" || /password/.test(el.autocomplete)) return "password";
  if (el.type === "email" || /\bemail\b/.test(el.autocomplete)) return "email";
  return null;
}

/**
 * Whether English can be recognised on this device. Passwords are dictated only then: with server recognition
 * the audio of the password would leave the device. A browser that does not know `processLocally` would silently
 * ignore it and use its server, so its absence counts as "no".
 */
let localStatus: "ok" | "downloading" | "no" | null = null;
async function localEnglish(Ctor: RecognitionCtor): Promise<"ok" | "downloading" | "no"> {
  if (localStatus === "ok" || localStatus === "no") return localStatus;
  if (typeof Ctor.available !== "function" || !("processLocally" in Ctor.prototype)) return (localStatus = "no");
  const opts: LocalOptions = { langs: [SPELL_LANG], processLocally: true };
  try {
    const s = await Ctor.available(opts);
    if (s === "available") return (localStatus = "ok");
    if (s === "downloadable" && typeof Ctor.install === "function") {
      Ctor.install(opts)
        .then((ok) => (localStatus = ok ? "ok" : "no"))
        .catch(() => (localStatus = null));
      return (localStatus = "downloading");
    }
    if (s === "downloading") return "downloading";
    return (localStatus = "no");
  } catch {
    return "no";
  }
}

function focusNextField(from: HTMLElement) {
  const scope = (from as HTMLInputElement).form ?? document;
  const list = Array.from(scope.querySelectorAll<HTMLElement>(TEXT_INPUT)).filter(isVisible);
  const next = list[list.indexOf(from) + 1];
  if (next) next.focus();
  else from.blur();
}

/** Always mounted (inside the settings widget): runs the hands-free modes even while the panel is closed. */
export function HandsFreeRuntime({ m, lang }: { m: Msgs; lang: string }) {
  const h = useHands();
  const liveText = useLive();
  const scanText = useScan();
  const ring = useRef<HTMLDivElement>(null);
  const msgs = useRef(m);
  // Which recogniser runs: the page language, or English for a focused e-mail / password field.
  const [mode, setMode] = useState<VoiceMode>("ui");
  const modeRef = useRef<VoiceMode>("ui");
  // A message to show once the recogniser for the new mode has started (it would otherwise say "listening").
  const note = useRef<string | null>(null);

  useEffect(() => {
    msgs.current = m;
  }, [m]);

  // ---- follow focus: e-mail and password fields switch the recogniser to English ----
  useEffect(() => {
    if (!h.voice) return;
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    let alive = true;
    const go = (next: VoiceMode, message: string | null) => {
      if (next === modeRef.current) {
        if (message) setLive(message);
        return;
      }
      note.current = message;
      modeRef.current = next;
      setMode(next);
    };
    const update = async () => {
      const kind = spellKind(document.activeElement);
      if (kind !== "password") return go(kind ?? "ui", null);
      const s = await localEnglish(Ctor);
      if (!alive || spellKind(document.activeElement) !== "password") return;
      if (s === "ok") return go("password", null);
      go("ui", s === "downloading" ? msgs.current.passwordDownloading : msgs.current.passwordNote);
    };
    // focusout fires before the next field is focused: look once focus has settled.
    const later = () => window.setTimeout(() => alive && void update(), 0);
    void update();
    document.addEventListener("focusin", later);
    document.addEventListener("focusout", later);
    return () => {
      alive = false;
      document.removeEventListener("focusin", later);
      document.removeEventListener("focusout", later);
      modeRef.current = "ui";
      setMode("ui");
    };
  }, [h.voice]);

  useEffect(() => {
    loadOnce();
  }, []);

  // ---- hover to click ----
  // With the mode off, it still works on the few controls marked data-dwell-always (the settings button and the
  // hands-free switches), with a longer delay: someone with only a head / eye tracker can then turn the modes on alone.
  useEffect(() => {
    const selector = h.dwell ? POINTABLE : ALWAYS_DWELL;
    const delay = h.dwell ? h.delay : ALWAYS_DWELL_MS;
    let target: Element | null = null;
    let raf = 0;
    const box = ring.current;

    const cancel = () => {
      cancelAnimationFrame(raf);
      if (box) box.hidden = true;
    };

    const begin = (el: Element) => {
      if (!box) return;
      const start = performance.now();
      const tick = (now: number) => {
        const r = el.getBoundingClientRect();
        box.hidden = false;
        box.style.left = `${r.left - 3}px`;
        box.style.top = `${r.top - 3}px`;
        box.style.width = `${r.width + 6}px`;
        box.style.height = `${r.height + 6}px`;
        const p = Math.min(1, (now - start) / delay);
        box.style.setProperty("--p", String(p));
        if (p >= 1) {
          box.hidden = true;
          if (el instanceof HTMLElement) activate(el);
          return; // target stays set: no repeat click until the pointer leaves
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };

    const onOver = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const el = (e.target as Element).closest(selector);
      if (el === target) return;
      cancel();
      target = el;
      if (el && isVisible(el)) begin(el);
    };
    const onLeave = () => {
      cancel();
      target = null;
    };

    document.addEventListener("pointerover", onOver);
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      cancel();
      document.removeEventListener("pointerover", onOver);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [h.dwell, h.delay]);

  // ---- single-key control: tap Ctrl = next control, Right Ctrl = previous, hold Ctrl = press it ----
  useEffect(() => {
    if (!h.ctrl) return;
    const HOLD_MS = 900;
    let timer = 0;
    let used = false; // another key or the mouse was used while Ctrl was down: it is a shortcut, not our gesture
    let fired = false;
    let side = "";
    let hideTimer = 0;

    const items = () =>
      Array.from(document.querySelectorAll<HTMLElement>(STEPPABLE)).filter(
        (el) => isVisible(el) && !el.closest("[data-scan-skip]"),
      );
    const label = (el: HTMLElement) => accessibleName(el).replace(/\s+/g, " ").trim().slice(0, 60) || el.tagName.toLowerCase();
    const show = (text: string) => {
      window.clearTimeout(hideTimer);
      setScan(text);
      hideTimer = window.setTimeout(() => setScan(""), 4000);
    };

    const step = (dir: 1 | -1) => {
      const list = items();
      if (!list.length) return;
      const at = list.indexOf(document.activeElement as HTMLElement);
      const next = at === -1 ? (dir === 1 ? 0 : list.length - 1) : (at + dir + list.length) % list.length;
      const el = list[next];
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "center" });
      show(`${label(el)} (${next + 1} ${msgs.current.ctrlOf} ${list.length})`);
    };
    const press = () => {
      const el = document.activeElement;
      if (!(el instanceof HTMLElement) || el === document.body || !el.matches(STEPPABLE)) return;
      if (el instanceof HTMLSelectElement) {
        show(`${msgs.current.ctrlPressed} ${label(el)}`);
        return openPicker(el);
      }
      if (el.matches(TEXT_INPUT)) return;
      show(`${msgs.current.ctrlPressed} ${label(el)}`);
      el.click();
    };

    const onDown = (e: KeyboardEvent) => {
      if (e.key === "Control") {
        if (e.repeat) return;
        used = false;
        fired = false;
        side = e.code;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          if (used) return;
          fired = true;
          press();
        }, HOLD_MS);
      } else {
        used = true;
        window.clearTimeout(timer);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key !== "Control") return;
      window.clearTimeout(timer);
      if (!used && !fired) step(side === "ControlRight" ? -1 : 1);
    };
    const cancel = () => {
      used = true;
      window.clearTimeout(timer);
    };

    document.documentElement.setAttribute("data-scan", "on");
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    window.addEventListener("pointerdown", cancel, true);
    window.addEventListener("blur", cancel);
    return () => {
      document.documentElement.removeAttribute("data-scan");
      window.clearTimeout(timer);
      window.clearTimeout(hideTimer);
      setScan("");
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("pointerdown", cancel, true);
      window.removeEventListener("blur", cancel);
    };
  }, [h.ctrl]);

  // ---- voice control ----
  useEffect(() => {
    if (!h.voice) return;
    const Ctor = recognitionCtor();
    if (!Ctor) {
      setLive(msgs.current.unsupported);
      setHands({ voice: false });
      return;
    }
    const rec = new Ctor();
    rec.lang = mode === "ui" ? lang : SPELL_LANG;
    // The password recogniser must run on the device (checked before this mode is entered); e-mail uses it when ready.
    if (mode === "password" || (mode === "email" && localStatus === "ok")) rec.processLocally = true;
    rec.continuous = true;
    rec.interimResults = false;
    let on = true;
    let hideChar = 0;

    /** Spelling into an e-mail or password field. The password itself is never shown or announced, only its last character. */
    const spell = (raw: string) => {
      const field = document.activeElement;
      const kind = spellKind(field);
      if (!kind || kind !== mode || !(field instanceof HTMLInputElement)) return;
      const ms = msgs.current;
      const cmd = matchSpellCommand(raw);
      if (cmd === "stop") return setHands({ voice: false });
      if (cmd === "done") return field.blur();
      if (cmd === "next") return focusNextField(field);
      if (cmd === "clear") {
        setNativeValue(field, "");
        return setLive(ms.spellCleared);
      }
      if (cmd === "delete") {
        setNativeValue(field, field.value.slice(0, -1));
        return setLive(kind === "password" ? ms.spellDeleted.replace("{n}", String(field.value.length)) : `${ms.heard} ${field.value}`);
      }
      const text = spokenToText(raw, kind);
      if (!text) return setLive(ms.spellNotUnderstood);
      const max = field.maxLength > 0 ? field.maxLength : Infinity;
      setNativeValue(field, (field.value + text).slice(0, max));
      if (kind === "email") return setLive(`${ms.heard} ${field.value}`);
      const last = field.value.slice(-1);
      const said = last === " " ? ms.spellSpace : last !== last.toLowerCase() ? `${last} (${ms.spellCapital})` : last;
      const shown = ms.spellLastChar.replace("{char}", said).replace("{n}", String(field.value.length));
      setLive(shown);
      // Like a phone keyboard: the character is visible for a moment, then hidden again.
      window.clearTimeout(hideChar);
      hideChar = window.setTimeout(() => live === shown && setLive(msgs.current.spellPassword), 2500);
    };

    const handle = (raw: string) => {
      const t = norm(raw);
      if (!t || speaking) return;
      const c = msgs.current.commands;
      const action = matchAction(raw, c);

      if (action === "stop") {
        closePicker(false);
        setHands({ voice: false });
        return;
      }

      // An open list takes the phrase first: a number, an option's name, read, close, scroll.
      if (picker && !picker.el.isConnected) closePicker(false);
      if (picker) {
        if (action === "close" || action === "back" || action === "done") {
          closePicker(true);
          return setLive(msgs.current.listClosed);
        }
        if (action === "read") return speakPicker(lang);
        const list = document.querySelector("[data-voice-picker-list]");
        if (action === "down" || action === "bottom") return void list?.scrollBy({ top: list.clientHeight * 0.8 });
        if (action === "up" || action === "top") return void list?.scrollBy({ top: -list.clientHeight * 0.8 });
        const opts = picker.options.map((o, i) => ({ item: i, name: norm(o.text) })).filter((x) => x.name);
        const q = stripClickVerb(raw, c.click);
        const exact = opts.find((x) => x.name === q || x.name === t);
        const n = parseNumber(raw, c.numbers, c.option);
        const i = exact ? exact.item : n !== null && n >= 1 && n <= picker.options.length ? n - 1 : pickTarget(opts, q);
        const chosen = i === null ? null : choosePicker(i);
        return setLive(chosen ? `${msgs.current.listChosen} ${chosen}` : `${msgs.current.notFound} ${raw.trim()}`);
      }
      if (action === "down") return void window.scrollBy({ top: window.innerHeight * 0.8, behavior: "auto" });
      if (action === "up") return void window.scrollBy({ top: -window.innerHeight * 0.8, behavior: "auto" });
      if (action === "top") return void window.scrollTo({ top: 0, behavior: "auto" });
      if (action === "back") return void history.back();
      if (action === "forward") return void history.forward();
      if (action === "bottom") return void window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "auto" });

      const active = document.activeElement;
      if (active instanceof HTMLElement && active.matches(TEXT_INPUT) && !(active instanceof HTMLSelectElement)) {
        if (action === "done") return void active.blur();
        const field = active as HTMLInputElement | HTMLTextAreaElement;
        // Passwords are never dictated: the audio goes to the speech service of the browser.
        if (field instanceof HTMLInputElement && field.type === "password") return setLive(msgs.current.passwordNote);
        setNativeValue(field, (field.value ? `${field.value} ` : "") + raw.trim());
        return setLive(`${msgs.current.heard} ${raw.trim()}`);
      }

      // "открой" / "прочитай" on a focused drop-down list opens it.
      if (active instanceof HTMLSelectElement && (action === "read" || c.click.some((v) => norm(v) === t))) {
        return activate(active);
      }

      // "click <name>": drop a leading verb, then match the visible control by its name.
      const q = stripClickVerb(raw, c.click);
      const named = Array.from(document.querySelectorAll(POINTABLE))
        .filter(isVisible)
        .map((el) => ({ item: el as HTMLElement, name: norm(accessibleName(el)) }))
        .filter((x) => x.name);
      const hit = pickTarget(named, q);
      if (hit) {
        setLive(`${msgs.current.heard} ${raw.trim()}`);
        activate(hit);
        const p = picker as Picker | null;
        if (p) setLive(msgs.current.listOpened.replace("{name}", p.name).replace("{n}", String(p.options.length)));
      } else {
        setLive(`${msgs.current.notFound} ${raw.trim()}`);
      }
    };

    // A single event can carry several finished phrases: handle every new one, in order, not just the last.
    rec.onresult = (e) => {
      for (let i = e.resultIndex ?? 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r?.isFinal) (mode === "ui" ? handle : spell)(r[0].transcript);
      }
    };
    rec.onerror = (e) => {
      // The English recogniser failed (e.g. the on-device model went away): fall back to page commands, keep voice on.
      if (mode !== "ui" && e.error !== "no-speech" && e.error !== "aborted" && e.error !== "not-allowed") {
        on = false;
        if (mode === "password") localStatus = null;
        note.current = mode === "password" ? msgs.current.passwordNote : msgs.current.unsupported;
        modeRef.current = "ui";
        setMode("ui");
        return;
      }
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        on = false;
        setLive(msgs.current.denied);
        setHands({ voice: false });
      } else if (e.error === "language-not-supported") {
        on = false;
        setLive(msgs.current.unsupported);
        setHands({ voice: false });
      }
    };
    const tryStart = () => {
      try {
        rec.start();
      } catch {
        // already started
      }
    };
    // The browser ends a session now and then (silence, network): keep listening while the mode is on.
    rec.onend = () => {
      if (on) window.setTimeout(() => on && tryStart(), 300);
    };

    setLive(
      note.current ?? (mode === "email" ? msgs.current.spellEmail : mode === "password" ? msgs.current.spellPassword : msgs.current.listening),
    );
    note.current = null;
    tryStart();
    return () => {
      on = false;
      window.clearTimeout(hideChar);
      rec.onend = null;
      rec.abort();
      setLive("");
    };
  }, [h.voice, lang, mode]);

  return (
    <>
      <div ref={ring} hidden className={styles.dwellRing} aria-hidden="true" />
      <ListPicker m={m} lang={lang} />
      <p className="sr-only" role="status" aria-live="polite">
        {liveText}
      </p>
      {h.voice ? (
        <p className={styles.voiceBadge} aria-hidden="true">
          <span className={styles.voiceDot} />
          {liveText || m.listening}
        </p>
      ) : null}
      {h.ctrl ? (
        <p className={styles.voiceBadge} style={h.voice ? { bottom: 68 } : undefined} aria-hidden="true">
          <kbd>Ctrl</kbd> {scanText || m.ctrlReady}
        </p>
      ) : null}
    </>
  );
}

/** Controls shown inside the settings panel. */
export function HandsFreeControls({ m }: { m: Msgs }) {
  const h = useHands();
  const uid = useId();
  const delays = [
    [1000, m.delays.short],
    [1500, m.delays.normal],
    [2500, m.delays.long],
  ] as const;

  return (
    <fieldset className={styles.group}>
      <legend>{m.title}</legend>
      <p className={styles.speechNote}>{m.alwaysHelp}</p>
      <div className={styles.checks}>
        <label className={styles.check} data-dwell-always>
          <input type="checkbox" checked={h.dwell} onChange={(e) => setHands({ dwell: e.target.checked })} />
          <span>{m.dwell}</span>
        </label>
      </div>
      <p className={styles.speechNote}>{m.dwellHelp}</p>
      {h.dwell ? (
        <>
          <p className={styles.speechLabel}>{m.delay}</p>
          <div className={styles.options}>
            {delays.map(([v, label]) => (
              <label key={v} className={styles.option}>
                <input type="radio" name={`${uid}-delay`} checked={h.delay === v} onChange={() => setHands({ delay: v })} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </>
      ) : null}

      <div className={styles.checks} style={{ marginTop: 12 }}>
        <label className={styles.check} data-dwell-always>
          <input type="checkbox" checked={h.large} onChange={(e) => setHands({ large: e.target.checked })} />
          <span>{m.large}</span>
        </label>
        <label className={styles.check} data-dwell-always>
          <input type="checkbox" checked={h.voice} onChange={(e) => setHands({ voice: e.target.checked })} />
          <span>{m.voice}</span>
        </label>
      </div>
      <p className={styles.speechNote}>{m.voiceHelp}</p>

      <div className={styles.checks} style={{ marginTop: 12 }}>
        <label className={styles.check} data-dwell-always>
          <input type="checkbox" checked={h.ctrl} onChange={(e) => setHands({ ctrl: e.target.checked })} />
          <span>{m.ctrl}</span>
        </label>
      </div>
      <p className={styles.speechNote}>{m.ctrlHelp}</p>
    </fieldset>
  );
}

/** The open list: numbered options as large buttons, so it can be read, clicked, dwelled on, stepped with Ctrl or chosen by voice. */
function ListPicker({ m, lang }: { m: Msgs; lang: string }) {
  const p = usePicker();
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!p) return;
    // Focus the chosen option (or the first) so screen readers, keyboards and single-key Ctrl land in the list.
    const btn = box.current?.querySelector<HTMLButtonElement>('[aria-current="true"]') ?? box.current?.querySelector("button");
    btn?.focus({ preventScroll: true });
    btn?.scrollIntoView({ block: "nearest" });
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) closePicker(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [p]);

  if (!p) return null;
  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      className={styles.picker}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          closePicker(true);
        }
      }}
    >
      <p id={titleId} className={styles.pickerTitle}>
        {p.name}
      </p>
      <p className={styles.pickerHelp}>{m.listHelp}</p>
      <ol className={styles.pickerList} data-voice-picker-list>
        {p.options.map((o, i) => {
          const current = o.index === p.current;
          return (
            <li key={o.index}>
              <button type="button" aria-current={current ? "true" : undefined} onClick={() => choosePicker(i)}>
                <span className={styles.pickerNum} aria-hidden="true">
                  {i + 1}
                </span>
                <span>
                  {o.text}
                  {current ? <span className="sr-only">, {m.listCurrent}</span> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className={styles.pickerActions}>
        {typeof window !== "undefined" && "speechSynthesis" in window ? (
          <button type="button" onClick={() => speakPicker(lang)}>
            {m.listRead}
          </button>
        ) : null}
        <button type="button" onClick={() => closePicker(true)}>
          {m.listClose}
        </button>
      </div>
    </div>
  );
}
