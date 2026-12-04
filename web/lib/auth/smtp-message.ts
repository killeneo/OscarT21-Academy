// Pure helpers of the SMTP transport: configuration and message building (no imports, unit-tested with node --test).

export type SmtpConfig = {
  host: string;
  port: number;
  /** Implicit TLS from the first byte (port 465). Otherwise STARTTLS is used when the server offers it. */
  secure: boolean;
  user: string | null;
  password: string | null;
  /** Envelope sender address and the From header ("Name <address>" or a bare address). */
  fromAddress: string;
  fromName: string;
  /** Plain-text SMTP without TLS: only for a mail catcher on this machine (Mailpit in development). */
  allowPlain: boolean;
};

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
// Deliberately strict: no spaces, angle brackets, quotes or control characters anywhere in an address.
const ADDRESS_RE = /^[^\s<>"(),;:\\\u0000-\u001f\u007f]+@[^\s<>"(),;:\\\u0000-\u001f\u007f@]+\.[^\s<>"(),;:\\\u0000-\u001f\u007f@]{2,}$/;

export function isMailAddress(value: string): boolean {
  return value.length <= 254 && ADDRESS_RE.test(value);
}

/** Parses MAIL_FROM: `Name <no-reply@example.org>` or `no-reply@example.org`. */
export function parseFrom(value: string): { name: string; address: string } | null {
  const v = value.trim();
  if (/[\u0000-\u001f\u007f]/.test(v)) return null;
  const m = /^(.*?)\s*<([^<>]+)>$/.exec(v);
  const name = m ? m[1].replace(/^"|"$/g, "").trim() : "";
  const address = (m ? m[2] : v).trim();
  if (/[\r\n\u0000]/.test(name) || !isMailAddress(address)) return null;
  return { name, address };
}

/**
 * SMTP settings from the environment, or null when no SMTP host is set. Throws on settings that are present but
 * unusable, so a misconfiguration is loud instead of silently printing mails. Plain-text SMTP is allowed only to a
 * host on this machine; anything else must use TLS (implicit on 465, STARTTLS otherwise).
 */
export function smtpConfig(env: Record<string, string | undefined>): SmtpConfig | null {
  const host = env.SMTP_HOST?.trim();
  if (!host) return null;
  const port = Number(env.SMTP_PORT?.trim() || "587");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("SMTP_PORT is invalid");
  const from = parseFrom(env.MAIL_FROM ?? "");
  if (!from) throw new Error("MAIL_FROM is missing or invalid");
  const user = env.SMTP_USER?.trim() || null;
  const password = env.SMTP_PASSWORD ?? null;
  if (user && !password) throw new Error("SMTP_PASSWORD is missing");
  const secureRaw = env.SMTP_SECURE?.trim().toLowerCase();
  const secure = secureRaw ? secureRaw === "true" || secureRaw === "1" : port === 465;
  return { host, port, secure, user, password: user ? password : null, fromAddress: from.address, fromName: from.name, allowPlain: LOCAL_HOSTS.has(host) };
}

/** RFC 2047 encoded-words for non-ASCII header text, split so no encoded word exceeds 75 characters. */
export function encodeHeader(text: string): string {
  if (/[\r\n]/.test(text)) throw new Error("line break in a mail header");
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const words: string[] = [];
  let chunk = "";
  for (const ch of text) {
    // 45 bytes of UTF-8 -> 60 base64 characters -> 72 with the =?UTF-8?B? ... ?= wrapper.
    if (Buffer.byteLength(chunk + ch, "utf8") > 45) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, "utf8").toString("base64")}?=`).join("\r\n ");
}

/**
 * A complete text/plain message with CRLF line endings. The body is base64 (UTF-8), so no line can start with a dot
 * and no line is too long. Every header value is checked for line breaks (header injection).
 */
export function buildMessage(m: { fromName: string; fromAddress: string; to: string; subject: string; text: string; date: Date; messageId: string }): string {
  if (!isMailAddress(m.to) || !isMailAddress(m.fromAddress)) throw new Error("invalid mail address");
  if (!/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/.test(m.messageId)) throw new Error("invalid message id");
  const from = m.fromName ? `${encodeHeader(m.fromName.replace(/["\\]/g, ""))} <${m.fromAddress}>` : m.fromAddress;
  const body = Buffer.from(m.text.replace(/\r\n?/g, "\n").replace(/\n/g, "\r\n"), "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n");
  return [
    `From: ${from}`,
    `To: ${m.to}`,
    `Subject: ${encodeHeader(m.subject)}`,
    `Date: ${m.date.toUTCString()}`,
    `Message-ID: <${m.messageId}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "Auto-Submitted: auto-generated",
    "",
    body,
  ].join("\r\n");
}

/** Dot-stuffing for the DATA phase (RFC 5321 4.5.2), plus the terminating line. */
export function dataPayload(message: string): string {
  const normalized = message.replace(/\r?\n/g, "\r\n").replace(/\r\n$/, "");
  return `${normalized.replace(/(^|\r\n)\./g, "$1..")}\r\n.\r\n`;
}
