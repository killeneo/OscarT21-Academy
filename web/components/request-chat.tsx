"use client";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { Messages } from "@/lib/i18n";
import type { ChatAttachment, ChatMessage, ChatSide, ChatState } from "@/lib/requests/chat-service";
import { ComplaintDialog } from "./complaint-dialog";
import { MessageMenu, type MenuItem } from "./message-menu";
import styles from "./chat.module.css";

type T = Messages["chat"];
const MESSAGE_MAX = 2000;
const FILES_MAX = 3;
const FAST_MS = 5_000;
const SLOW_MS = 30_000;
const IDLE_MS = 120_000;

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
const chars = (s: string) => [...s].length;

function errorText(t: T, code: string): string {
  return Object.hasOwn(t.errors, code) ? t.errors[code as keyof T["errors"]] : t.errors.server_error;
}

function sortMessages(list: ChatMessage[]): ChatMessage[] {
  return [...list].sort((a, b) => (a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt < b.createdAt ? -1 : 1));
}

/** Inserts new messages and replaces changed ones (edits, deletions) by id. */
function merge(list: ChatMessage[], changes: ChatMessage[]): ChatMessage[] {
  if (changes.length === 0) return list;
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const c of changes) byId.set(c.id, c);
  return sortMessages([...byId.values()]);
}

async function call(url: string, init: RequestInit): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; code: string }> {
  try {
    const res = await fetch(url, { cache: "no-store", ...init });
    const data = (await res.json().catch(() => null)) as ({ ok?: boolean; error?: { code?: string } } & Record<string, unknown>) | null;
    return res.ok && data?.ok ? { ok: true, data } : { ok: false, code: data?.error?.code ?? "server_error" };
  } catch {
    return { ok: false, code: "network" };
  }
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: body === undefined ? undefined : { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export type ChatLabels = { names: Record<ChatSide, string>; locale: string };
type TranslationResult = { ok: true; text: string; sameLanguage: boolean; fallback: boolean; lang: string } | { ok: false; code: string };
type TranslationState = { forBody: string; open: boolean; loading: boolean; result: TranslationResult | null };

function formatSize(bytes: number, locale: string): string {
  const mb = bytes >= 1024 * 1024;
  return new Intl.NumberFormat(locale, { style: "unit", unit: mb ? "megabyte" : "kilobyte", maximumFractionDigits: 1 }).format(
    mb ? bytes / (1024 * 1024) : Math.max(1, Math.round(bytes / 1024)),
  );
}

function nameOf(side: ChatSide | null, labels: ChatLabels, t: T): string {
  return side ? labels.names[side] : t.deletedUser;
}

type ItemProps = {
  m: ChatMessage;
  t: T;
  labels: ChatLabels;
  requestId: string;
  /** The viewer's side; null for a moderator (read-only). */
  viewer: ChatSide | null;
  canWrite: boolean;
  editing: boolean;
  busy: boolean;
  onReply?: (m: ChatMessage) => void;
  onEdit?: (m: ChatMessage | null) => void;
  onSave?: (m: ChatMessage, body: string) => void;
  onDelete?: (m: ChatMessage) => void;
  /** Machine translation of someone else's message (ADR 0007); absent when translation is off or in the staff view. */
  onTranslate?: (m: ChatMessage) => Promise<TranslationResult>;
  /** Report someone else's message (ADR 0009); absent in the staff view. */
  onReport?: (m: ChatMessage) => void;
  /** Id of the hint that says how to open a message's menu (read by screen readers with each message). */
  menuHintId?: string;
  /** Label of the "report" menu item (from the complaints dictionary). */
  reportLabel?: string;
  /**
   * Roving tab stop: the list is one Tab stop and the arrows move between messages. When set, only the message marked
   * as the tab stop is reachable with Tab; without it (the staff view) every message with a menu is.
   */
  roving?: { tabStop: boolean; onFocus: () => void; onMove: (key: "ArrowUp" | "ArrowDown" | "Home" | "End") => void };
};

/** Whether a message has any action in its menu (the same rules ChatItem uses to build the menu). */
export function messageHasMenu(m: ChatMessage, o: { viewer: ChatSide | null; canWrite: boolean; editing: boolean; translate: boolean; report: boolean }): boolean {
  if (o.viewer === null || m.deleted || o.editing) return false;
  const mine = m.side === o.viewer;
  if (o.canWrite) return true; // "reply" is always there
  if (o.translate && !mine && m.body !== "") return true;
  return !mine && m.side !== null && o.report;
}

/** One message. Also used by the moderator's read-only view (without the action buttons). */
export function ChatItem({ m, t, labels, requestId, viewer, canWrite, editing, busy, onReply, onEdit, onSave, onDelete, onTranslate, onReport, menuHintId, reportLabel, roving }: ItemProps) {
  const uid = useId();
  const mine = viewer !== null && m.side === viewer;
  const date = new Intl.DateTimeFormat(labels.locale, { dateStyle: "short", timeStyle: "short" });
  const [draft, setDraft] = useState(m.body);
  const editRef = useRef<HTMLTextAreaElement>(null);
  const [tr, setTr] = useState<TranslationState | null>(null);
  // A translation belongs to the text it was made from; after an edit it is simply not shown.
  const current = tr && tr.forBody === m.body ? tr : null;
  const canTranslate = Boolean(onTranslate) && !mine && !m.deleted && m.body !== "" && !editing;
  const shown = Boolean(current?.open && current.result?.ok);

  async function toggleTranslation() {
    if (!onTranslate) return;
    if (current?.result?.ok) {
      setTr({ ...current, open: !current.open });
      return;
    }
    setTr({ forBody: m.body, open: true, loading: true, result: null });
    const result = await onTranslate(m);
    setTr({ forBody: m.body, open: true, loading: false, result });
  }

  useEffect(() => {
    if (editing) editRef.current?.focus();
  }, [editing]);

  // Actions live in a context menu (right click, the menu key or Shift+F10, a long press on touch screens).
  const itemRef = useRef<HTMLLIElement>(null);
  const pressTimer = useRef<number | undefined>(undefined);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback((restoreFocus: boolean) => {
    setMenu(null);
    if (restoreFocus) itemRef.current?.focus();
  }, []);
  const actions: MenuItem[] = [];
  if (viewer !== null && !m.deleted && !editing) {
    if (canWrite) actions.push({ key: "reply", label: t.reply, onSelect: () => onReply?.(m) });
    if (canTranslate) actions.push({ key: "translate", label: shown ? t.showOriginal : t.translate, onSelect: () => void toggleTranslation(), disabled: current?.loading });
    if (mine && canWrite) {
      actions.push({
        key: "edit",
        label: t.edit,
        onSelect: () => {
          setDraft(m.body);
          onEdit?.(m);
        },
      });
      actions.push({ key: "delete", label: t.delete, onSelect: () => onDelete?.(m), danger: true, disabled: busy });
    }
    if (!mine && m.side !== null && onReport && reportLabel) actions.push({ key: "report", label: reportLabel, onSelect: () => onReport(m), danger: true });
  }
  const hasMenu = actions.length > 0;
  const openAtItem = () => {
    const r = itemRef.current?.querySelector("article")?.getBoundingClientRect();
    if (r) setMenu({ x: r.left + 12, y: r.bottom - 4 });
  };

  return (
    <li
      ref={itemRef}
      id={`msg-${m.id}`}
      tabIndex={hasMenu && (roving ? roving.tabStop : true) ? 0 : -1}
      aria-describedby={hasMenu && menuHintId ? menuHintId : undefined}
      className={`${styles.item} ${mine ? styles.mine : ""}`}
      onFocus={(e) => {
        if (e.target === e.currentTarget) roving?.onFocus();
      }}
      onContextMenu={(e) => {
        if (!hasMenu || (e.target as HTMLElement).closest("textarea, input, a")) return;
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
      onKeyDown={(e) => {
        if (!hasMenu || e.target !== e.currentTarget) return;
        if (roving && (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "Home" || e.key === "End")) {
          e.preventDefault();
          roving.onMove(e.key);
          return;
        }
        if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey) || e.key === "Enter") {
          e.preventDefault();
          openAtItem();
        }
      }}
      onTouchStart={(e) => {
        if (!hasMenu) return;
        const touch = e.touches[0];
        window.clearTimeout(pressTimer.current);
        pressTimer.current = window.setTimeout(() => setMenu({ x: touch.clientX, y: touch.clientY }), 550);
      }}
      onTouchEnd={() => window.clearTimeout(pressTimer.current)}
      onTouchMove={() => window.clearTimeout(pressTimer.current)}
    >
      <article aria-labelledby={`${uid}-who`} className={styles.bubble}>
        <p className={styles.meta}>
          <span id={`${uid}-who`} className={styles.author}>
            {mine ? t.you : nameOf(m.side, labels, t)}
          </span>{" "}
          <time dateTime={m.createdAt} suppressHydrationWarning>
            {date.format(new Date(m.createdAt))}
          </time>
          {m.editedAt && !m.deleted ? <span className={styles.edited}> · {t.edited}</span> : null}
        </p>

        {m.replyTo ? (
          <p className={styles.quote}>
            <a href={`#msg-${m.replyTo.id}`}>
              <span className="sr-only">{t.reply}: </span>
              <strong>{viewer !== null && m.replyTo.side === viewer ? t.you : nameOf(m.replyTo.side, labels, t)}:</strong>{" "}
              {m.replyTo.deleted ? t.deleted : m.replyTo.snippet || `${t.attachmentOnly} (${fill(t.filesCount, { n: m.replyTo.files })})`}
            </a>
          </p>
        ) : null}

        {m.deleted ? (
          <p className={styles.deleted}>{t.deleted}</p>
        ) : editing ? (
          <form
            className={styles.editForm}
            onSubmit={(e) => {
              e.preventDefault();
              onSave?.(m, draft);
            }}
          >
            <label htmlFor={`${uid}-edit`} className="sr-only">
              {t.editLabel}
            </label>
            <textarea
              id={`${uid}-edit`}
              ref={editRef}
              className={styles.textarea}
              value={draft}
              maxLength={MESSAGE_MAX}
              rows={3}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") onEdit?.(null);
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  onSave?.(m, draft);
                }
              }}
            />
            <div className={styles.row}>
              <button type="submit" className={styles.primary} disabled={busy}>
                {t.save}
              </button>
              <button type="button" className={styles.secondary} onClick={() => onEdit?.(null)} disabled={busy}>
                {t.cancel}
              </button>
            </div>
          </form>
        ) : m.body ? (
          <p className={styles.body}>{m.body}</p>
        ) : null}

        {canTranslate ? (
          <div id={`${uid}-tr`} aria-live="polite">
            {current?.open && current.result ? (
              current.result.ok ? (
                current.result.sameLanguage ? (
                  <p className={styles.translation}>{t.sameLanguage}</p>
                ) : (
                  <div className={styles.translation}>
                    <p className={styles.translationLabel}>{current.result.fallback ? t.translatedToUz : t.translated}</p>
                    <p lang={current.result.lang} className={styles.body}>
                      {current.result.text}
                    </p>
                  </div>
                )
              ) : (
                <p className={styles.error}>
                  {errorText(t, current.result.code === "not_configured" ? "translation_failed" : current.result.code)}
                </p>
              )
            ) : null}
          </div>
        ) : null}

        {!m.deleted && m.attachments.length > 0 ? (
          <ul className={styles.files}>
            {m.attachments.map((a) => (
              <li key={a.id}>
                <a href={`/api/requests/${requestId}/attachments/${a.id}`} download={a.fileName} className={styles.file}>
                  {fill(t.download, { name: a.fileName, size: formatSize(a.size, labels.locale) })}
                </a>
              </li>
            ))}
          </ul>
        ) : null}

        {current?.loading ? (
          <p className={styles.hint} role="status">
            {t.translating}
          </p>
        ) : null}
      </article>
      {menu && actions.length > 0 ? <MessageMenu label={t.menuLabel} items={actions} at={menu} onClose={closeMenu} /> : null}
    </li>
  );
}

type Props = {
  requestId: string;
  viewer: ChatSide;
  counterpartName: string;
  locale: string;
  initial: { state: ChatState; messages: ChatMessage[]; hasOlder: boolean };
  t: T;
  /** Interface locale (ru, uz, uz-cyrl, kaa, ky, kk, en): the language messages are translated into. */
  uiLang: string;
  translationEnabled: boolean;
  /** Complaint texts (ADR 0009); without them the chat offers no "report" actions. */
  complaintT?: Messages["complaints"];
};

/**
 * The chat of one request for its two sides. New messages, edits and deletions arrive by polling (every 5 s while
 * the tab is visible and in use, every 30 s when idle, paused in a hidden tab). Incoming messages are announced
 * through a polite live region; the list itself is not live, so a screen reader does not reread it on every poll.
 */
export function RequestChat({ requestId, viewer, counterpartName, locale, initial, t, uiLang, translationEnabled, complaintT }: Props) {
  const uid = useId();
  // What the complaint dialog is about: the other side ("user"), one of their messages, or nothing (closed).
  const [report, setReport] = useState<ChatMessage | "user" | null>(null);
  const base = `/api/requests/${requestId}`;
  const labels: ChatLabels = {
    locale,
    names: viewer === "parent" ? { parent: t.you, specialist: counterpartName } : { parent: counterpartName, specialist: t.you },
  };

  const [messages, setMessages] = useState<ChatMessage[]>(initial.messages);
  const [state, setState] = useState<ChatState>(initial.state);
  const [hasOlder, setHasOlder] = useState(initial.hasOlder);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [files, setFiles] = useState<ChatAttachment[]>([]);
  const [uploading, setUploading] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  // Roving tab stop over the messages that have a menu: the last focused one, else the newest.
  const [activeId, setActiveId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const seqRef = useRef(initial.state.lastSeq);
  const activeAt = useRef(0);
  const markedRef = useRef<string | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const announce = (text: string) => {
    // Clearing first makes the same text be announced again.
    setAnnouncement("");
    window.setTimeout(() => setAnnouncement(text), 50);
  };

  const applyChanges = useCallback((changes: ChatMessage[], lastSeq?: string) => {
    if (lastSeq && BigInt(lastSeq) > BigInt(seqRef.current)) seqRef.current = lastSeq;
    setMessages((list) => merge(list, changes));
  }, []);

  // Polling.
  useEffect(() => {
    let timer: number | undefined;
    let stopped = false;
    activeAt.current = Date.now();
    const poll = async () => {
      window.clearTimeout(timer);
      if (stopped) return;
      if (document.visibilityState === "visible") {
        const res = await call(`${base}/messages?after=${encodeURIComponent(seqRef.current)}`, { method: "GET" });
        if (stopped) return;
        if (res.ok) {
          const changes = res.data.messages as ChatMessage[];
          const next = res.data.state as ChatState;
          const incoming = changes.filter((c) => c.side !== viewer && !c.deleted && !c.editedAt && BigInt(c.seq) > BigInt(seqRef.current));
          applyChanges(changes, next.lastSeq);
          setState(next);
          if (incoming.length > 0) {
            activeAt.current = Date.now();
            announce(fill(t.announceNew, { name: nameOf(incoming[incoming.length - 1].side, labels, t) }));
          }
          setError((e) => (e === "network" ? null : e));
        } else if (res.code === "network") {
          setError("network");
        }
      }
      const idle = Date.now() - activeAt.current > IDLE_MS;
      timer = window.setTimeout(poll, idle ? SLOW_MS : FAST_MS);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        activeAt.current = Date.now();
        void poll();
      }
    };
    const onActivity = () => {
      activeAt.current = Date.now();
    };
    timer = window.setTimeout(poll, FAST_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("keydown", onActivity);
    window.addEventListener("pointerdown", onActivity);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("keydown", onActivity);
      window.removeEventListener("pointerdown", onActivity);
    };
    // labels/t are stable for the page's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, viewer, applyChanges]);

  // Mark read up to the newest message shown, while the page is visible.
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (!last || markedRef.current === last.id || document.visibilityState !== "visible") return;
    markedRef.current = last.id;
    void call(`${base}/messages/read`, json("POST", { lastMessageId: last.id }));
  }, [messages, base]);

  async function loadOlder() {
    const first = messages[0];
    if (!first) return;
    setLoadingOlder(true);
    const res = await call(`${base}/messages?before=${first.id}`, { method: "GET" });
    setLoadingOlder(false);
    if (!res.ok) return setError(res.code);
    setMessages((list) => merge(list, res.data.messages as ChatMessage[]));
    setHasOlder(Boolean(res.data.hasOlder));
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (busy || uploading) return;
    const body = draft.trim();
    if (!body && files.length === 0) {
      setError("invalid_input");
      textRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const res = await call(`${base}/messages`, json("POST", { body: draft, replyToId: replyTo?.id ?? null, attachmentIds: files.map((f) => f.id) }));
    setBusy(false);
    if (!res.ok) {
      setError(res.code);
      if (res.code === "chat_closed" || res.code === "unavailable") setState((s) => ({ ...s, canWrite: false }));
      return;
    }
    const message = res.data.message as ChatMessage;
    // The poll cursor is not moved here: changes with a lower counter may still be on their way.
    applyChanges([message]);
    setDraft("");
    setFiles([]);
    setReplyTo(null);
    announce(t.announceSent);
    activeAt.current = Date.now();
    textRef.current?.focus();
    window.requestAnimationFrame(() => document.getElementById(`msg-${message.id}`)?.scrollIntoView({ block: "nearest" }));
  }

  async function upload(list: FileList | null) {
    if (!list) return;
    setError(null);
    const room = FILES_MAX - files.length;
    const chosen = [...list].slice(0, Math.max(0, room));
    if (list.length > room) setError("limit_reached");
    for (const file of chosen) {
      setUploading(file.name);
      const res = await call(`${base}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
        body: file,
      });
      if (!res.ok) {
        setError(res.code);
        break;
      }
      setFiles((f) => [...f, res.data.attachment as ChatAttachment]);
    }
    setUploading(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function removeFile(f: ChatAttachment) {
    setFiles((list) => list.filter((x) => x.id !== f.id));
    await call(`${base}/attachments/${f.id}`, json("DELETE"));
    textRef.current?.focus();
  }

  async function save(m: ChatMessage, body: string) {
    setBusy(true);
    setError(null);
    const res = await call(`${base}/messages/${m.id}`, json("PATCH", { body }));
    setBusy(false);
    if (!res.ok) return setError(res.code);
    const message = res.data.message as ChatMessage;
    // The poll cursor is not moved here: changes with a lower counter may still be on their way.
    applyChanges([message]);
    setEditingId(null);
    announce(t.announceSaved);
    document.getElementById(`msg-${m.id}`)?.focus();
  }

  async function remove(m: ChatMessage) {
    if (!window.confirm(t.confirmDelete)) return;
    setBusy(true);
    setError(null);
    const res = await call(`${base}/messages/${m.id}`, json("DELETE"));
    setBusy(false);
    if (!res.ok) return setError(res.code);
    const message = res.data.message as ChatMessage;
    // The poll cursor is not moved here: changes with a lower counter may still be on their way.
    applyChanges([message]);
    if (replyTo?.id === m.id) setReplyTo(null);
    announce(t.announceDeleted);
    document.getElementById(`msg-${m.id}`)?.focus();
  }

  async function translate(m: ChatMessage): Promise<TranslationResult> {
    const res = await call(`${base}/messages/${m.id}/translate`, json("POST", { lang: uiLang }));
    if (!res.ok) return res;
    const value = res.data.translation as { text: string; sameLanguage: boolean; fallback: boolean; lang: string };
    return { ok: true, ...value };
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void send();
    }
    if (e.key === "Escape" && replyTo) setReplyTo(null);
  }

  const menuIds = messages
    .filter((m) =>
      messageHasMenu(m, { viewer, canWrite: state.canWrite, editing: editingId === m.id, translate: translationEnabled, report: Boolean(complaintT) }),
    )
    .map((m) => m.id);
  const tabStopId = activeId && menuIds.includes(activeId) ? activeId : (menuIds.at(-1) ?? null);
  function moveFocus(from: string, key: "ArrowUp" | "ArrowDown" | "Home" | "End") {
    const i = menuIds.indexOf(from);
    const next = key === "Home" ? 0 : key === "End" ? menuIds.length - 1 : key === "ArrowUp" ? Math.max(0, i - 1) : Math.min(menuIds.length - 1, i + 1);
    const id = menuIds[next];
    if (!id) return;
    setActiveId(id);
    document.getElementById(`msg-${id}`)?.focus();
  }

  const left = MESSAGE_MAX - chars(draft);
  const closedText = state.status === "accepted" || state.status === "awaiting_payment" || state.status === "paid" ? t.unavailable : t.closed;

  return (
    <section aria-labelledby={`${uid}-title`} id="chat" className={styles.chat}>
      <h2 id={`${uid}-title`} className={styles.title}>
        {t.title}
      </h2>
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>
      {translationEnabled ? <p className={styles.hint}>{t.translateNotice}</p> : null}
      {messages.length > 0 ? (
        <p id={`${uid}-menu-hint`} className={styles.hint}>
          {t.menuHint}
        </p>
      ) : null}

      {hasOlder ? (
        <p>
          <button type="button" className={styles.secondary} onClick={loadOlder} disabled={loadingOlder}>
            {loadingOlder ? t.loading : t.showOlder}
          </button>
        </p>
      ) : null}

      {messages.length === 0 ? (
        <p className={styles.muted}>{t.empty}</p>
      ) : (
        <ol className={styles.list} aria-label={t.logLabel}>
          {messages.map((m) => (
            <ChatItem
              key={m.id}
              m={m}
              t={t}
              labels={labels}
              requestId={requestId}
              viewer={viewer}
              canWrite={state.canWrite}
              editing={editingId === m.id}
              busy={busy}
              onReply={(msg) => {
                setReplyTo(msg);
                textRef.current?.focus();
              }}
              onEdit={(msg) => {
                setEditingId(msg?.id ?? null);
                if (!msg) document.getElementById(`msg-${m.id}`)?.focus();
              }}
              onSave={save}
              onDelete={remove}
              onTranslate={translationEnabled ? translate : undefined}
              onReport={complaintT ? (msg) => setReport(msg) : undefined}
              reportLabel={complaintT?.reportMessage}
              menuHintId={`${uid}-menu-hint`}
              roving={{ tabStop: m.id === tabStopId, onFocus: () => setActiveId(m.id), onMove: (key) => moveFocus(m.id, key) }}
            />
          ))}
        </ol>
      )}

      <div aria-live="assertive">
        {error ? (
          <p className={styles.error} id={`${uid}-error`}>
            {errorText(t, error)}
          </p>
        ) : null}
      </div>

      {state.canWrite ? (
        <form className={styles.composer} onSubmit={send} aria-labelledby={`${uid}-title`}>
          {replyTo ? (
            <div className={styles.replying}>
              <p>{fill(t.replyingTo, { text: replyTo.body ? replyTo.body.replace(/\s+/g, " ").slice(0, 120) : t.attachmentOnly })}</p>
              <button type="button" className={styles.link} onClick={() => setReplyTo(null)}>
                {t.cancelReply}
              </button>
            </div>
          ) : null}
          <label htmlFor={`${uid}-text`} className={styles.label}>
            {t.messageLabel}
          </label>
          <p id={`${uid}-hint`} className={styles.hint}>
            {t.privacyHint} {t.sendHint}
          </p>
          <textarea
            id={`${uid}-text`}
            ref={textRef}
            className={styles.textarea}
            rows={3}
            maxLength={MESSAGE_MAX}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            aria-describedby={`${uid}-hint ${uid}-count${error ? ` ${uid}-error` : ""}`}
            aria-invalid={error === "invalid_input" ? true : undefined}
          />
          <p id={`${uid}-count`} className={styles.hint} aria-live={left <= 100 ? "polite" : "off"}>
            {left <= 200 ? fill(t.counter, { n: left }) : ""}
          </p>

          {files.length > 0 ? (
            <ul className={styles.pending} aria-label={t.pendingFiles}>
              {files.map((f) => (
                <li key={f.id}>
                  <span>
                    {f.fileName} ({formatSize(f.size, locale)})
                  </span>
                  <button type="button" className={styles.link} onClick={() => removeFile(f)} aria-label={fill(t.removeFile, { name: f.fileName })}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {uploading ? (
            <p className={styles.hint} role="status">
              {fill(t.uploading, { name: uploading })}
            </p>
          ) : null}

          <div className={styles.row}>
            <button type="submit" className={styles.primary} disabled={busy || uploading !== null}>
              {busy ? t.sending : t.send}
            </button>
            <label className={`${styles.secondary} ${styles.fileButton} ${files.length >= FILES_MAX ? styles.fileButtonOff : ""}`}>
              <input
                ref={fileRef}
                type="file"
                multiple
                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                className={styles.fileInput}
                disabled={files.length >= FILES_MAX || uploading !== null}
                aria-describedby={`${uid}-files`}
                onChange={(e) => void upload(e.target.files)}
              />
              {t.attach}
            </label>
          </div>
          <p id={`${uid}-files`} className={styles.hint}>
            {t.attachHint}
          </p>
        </form>
      ) : (
        <p className={styles.closed}>{closedText}</p>
      )}
      {complaintT ? (
        <>
          <p className={styles.hint}>
            <button type="button" className={styles.link} onClick={() => setReport("user")} aria-haspopup="dialog">
              {complaintT.reportUser}
            </button>
          </p>
          <ComplaintDialog
            t={complaintT}
            open={report !== null}
            onClose={() => setReport(null)}
            target={report === "user" || report === null ? "request_user" : "request_message"}
            targetId={requestId}
            messageId={report !== null && report !== "user" ? report.id : null}
            quote={report !== null && report !== "user" ? (report.body ? report.body.replace(/\s+/g, " ").slice(0, 300) : t.attachmentOnly) : undefined}
          />
        </>
      ) : null}
    </section>
  );
}
