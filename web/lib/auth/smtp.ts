// Minimal SMTP client (RFC 5321) for transactional mail: one message per connection. Server-only, no dependencies.
// TLS certificates are always verified. Errors carry only the SMTP reply code: replies can echo addresses, and the
// message itself contains account links, so neither is ever logged.
import { randomUUID } from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import { buildMessage, dataPayload, type SmtpConfig } from "./smtp-message.ts";

const TIMEOUT_MS = 20_000;

export class SmtpError extends Error {
  readonly step: string;
  readonly code: number | null;
  constructor(step: string, code: number | null) {
    super(`smtp ${step} failed${code ? ` (${code})` : ""}`);
    this.step = step;
    this.code = code;
  }
}

type Reply = { code: number; lines: string[] };

/** Reads SMTP replies (multi-line replies end with "NNN " instead of "NNN-") from a socket. */
class ReplyReader {
  private buffer = "";
  private lines: string[] = [];
  private replies: Reply[] = [];
  private waiting: { resolve: (r: Reply) => void; reject: (e: Error) => void } | null = null;
  private failure: Error | null = null;
  private socket: net.Socket | null = null;
  private readonly onData = (chunk: Buffer) => this.push(chunk.toString("latin1"));
  private readonly onError = (err: Error) => this.fail(err);
  private readonly onClose = () => this.fail(new SmtpError("connection", null));

  attach(socket: net.Socket) {
    this.detach();
    this.socket = socket;
    socket.on("data", this.onData);
    socket.on("error", this.onError);
    socket.on("close", this.onClose);
  }

  detach() {
    this.socket?.off("data", this.onData).off("error", this.onError).off("close", this.onClose);
    this.socket = null;
  }

  private push(text: string) {
    this.buffer += text;
    if (this.buffer.length > 64 * 1024) return this.fail(new SmtpError("reply", null));
    let i: number;
    while ((i = this.buffer.indexOf("\r\n")) >= 0) {
      const line = this.buffer.slice(0, i);
      this.buffer = this.buffer.slice(i + 2);
      const m = /^(\d{3})([ -])(.*)$/.exec(line);
      if (!m) return this.fail(new SmtpError("reply", null));
      this.lines.push(m[3]);
      if (m[2] === " ") {
        this.replies.push({ code: Number(m[1]), lines: this.lines });
        this.lines = [];
      }
    }
    this.flush();
  }

  private fail(err: Error) {
    if (!this.failure) this.failure = err;
    this.flush();
  }

  private flush() {
    if (!this.waiting) return;
    const reply = this.replies.shift();
    if (reply) {
      const w = this.waiting;
      this.waiting = null;
      w.resolve(reply);
    } else if (this.failure) {
      const w = this.waiting;
      this.waiting = null;
      w.reject(this.failure);
    }
  }

  next(): Promise<Reply> {
    return new Promise((resolve, reject) => {
      this.waiting = { resolve, reject };
      this.flush();
    });
  }
}

function connect(config: SmtpConfig): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = config.secure
      ? tls.connect({ host: config.host, port: config.port, servername: config.host }, () => resolve(socket))
      : net.connect({ host: config.host, port: config.port }, () => resolve(socket));
    socket.once("error", reject);
    socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new SmtpError("timeout", null)));
  });
}

function upgrade(socket: net.Socket, host: string): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const secure = tls.connect({ socket, servername: host }, () => resolve(secure));
    secure.once("error", reject);
    secure.setTimeout(TIMEOUT_MS, () => secure.destroy(new SmtpError("timeout", null)));
  });
}

/** Sends one text message. Throws SmtpError (code only) on any failure. */
export async function sendSmtp(config: SmtpConfig, to: string, subject: string, text: string): Promise<void> {
  const domain = config.fromAddress.split("@")[1];
  const message = buildMessage({
    fromName: config.fromName, fromAddress: config.fromAddress, to, subject, text,
    date: new Date(), messageId: `${randomUUID()}@${domain}`,
  });

  let socket = await connect(config);
  const reader = new ReplyReader();
  reader.attach(socket);
  const send = (line: string) => socket.write(`${line}\r\n`);
  const expect = async (step: string, ok: number[]) => {
    const reply = await reader.next();
    if (!ok.includes(reply.code)) throw new SmtpError(step, reply.code);
    return reply;
  };

  try {
    await expect("greeting", [220]);
    send(`EHLO ${domain}`);
    let ehlo = await expect("ehlo", [250]);
    let secured = config.secure;
    if (!secured && ehlo.lines.some((l) => /^STARTTLS\b/i.test(l))) {
      send("STARTTLS");
      await expect("starttls", [220]);
      reader.detach();
      socket = await upgrade(socket, config.host);
      reader.attach(socket);
      secured = true;
      send(`EHLO ${domain}`);
      ehlo = await expect("ehlo", [250]);
    }
    if (!secured && !config.allowPlain) throw new SmtpError("tls-required", null);

    if (config.user && config.password !== null) {
      const auth = ehlo.lines.find((l) => /^AUTH\b/i.test(l))?.toUpperCase() ?? "";
      if (/\bPLAIN\b/.test(auth) || !/\bLOGIN\b/.test(auth)) {
        send(`AUTH PLAIN ${Buffer.from(`\u0000${config.user}\u0000${config.password}`, "utf8").toString("base64")}`);
        await expect("auth", [235]);
      } else {
        send("AUTH LOGIN");
        await expect("auth", [334]);
        send(Buffer.from(config.user, "utf8").toString("base64"));
        await expect("auth", [334]);
        send(Buffer.from(config.password, "utf8").toString("base64"));
        await expect("auth", [235]);
      }
    }

    send(`MAIL FROM:<${config.fromAddress}>`);
    await expect("mail-from", [250]);
    send(`RCPT TO:<${to}>`);
    await expect("rcpt-to", [250, 251]);
    send("DATA");
    await expect("data", [354]);
    socket.write(dataPayload(message));
    await expect("message", [250]);
    send("QUIT");
    await reader.next().catch(() => undefined);
  } finally {
    reader.detach();
    socket.destroy();
  }
}
