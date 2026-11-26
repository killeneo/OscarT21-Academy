// Unit tests for the SMTP transport: configuration, message building and a conversation with a fake server.
import assert from "node:assert/strict";
import net from "node:net";
import { test } from "node:test";
import { buildMessage, dataPayload, encodeHeader, parseFrom, smtpConfig } from "../lib/auth/smtp-message.ts";
import { sendSmtp, SmtpError } from "../lib/auth/smtp.ts";

const FROM = "YONMA-YON.UZ <no-reply@example.org>";

test("SMTP is configured only with a host and a valid sender; TLS is required except to this machine", () => {
  assert.equal(smtpConfig({}), null);
  assert.deepEqual(smtpConfig({ SMTP_HOST: "localhost", SMTP_PORT: "1025", MAIL_FROM: FROM }), {
    host: "localhost", port: 1025, secure: false, user: null, password: null, fromAddress: "no-reply@example.org", fromName: "YONMA-YON.UZ", allowPlain: true,
  });
  const prod = smtpConfig({ SMTP_HOST: "smtp.example.org", SMTP_PORT: "465", SMTP_USER: "u", SMTP_PASSWORD: "p", MAIL_FROM: "no-reply@example.org" });
  assert.equal(prod.secure, true, "465 means implicit TLS");
  assert.equal(prod.allowPlain, false);
  assert.equal(smtpConfig({ SMTP_HOST: "smtp.example.org", MAIL_FROM: FROM }).port, 587);
  assert.throws(() => smtpConfig({ SMTP_HOST: "smtp.example.org" }), /MAIL_FROM/);
  assert.throws(() => smtpConfig({ SMTP_HOST: "smtp.example.org", MAIL_FROM: FROM, SMTP_PORT: "99999" }), /SMTP_PORT/);
  assert.throws(() => smtpConfig({ SMTP_HOST: "smtp.example.org", MAIL_FROM: FROM, SMTP_USER: "u" }), /SMTP_PASSWORD/);
});

test("sender and recipient addresses cannot smuggle SMTP commands or headers", () => {
  assert.deepEqual(parseFrom("Name <a@b.org>"), { name: "Name", address: "a@b.org" });
  for (const bad of ["a@b.org\r\nBcc: x@y.org", "Name\r\n <a@b.org>", "<a@b.org>>", "a b@c.org", "nobody"]) assert.equal(parseFrom(bad), null, JSON.stringify(bad));
  const base = { fromName: "X", fromAddress: "a@b.org", subject: "S", text: "T", date: new Date(0), messageId: "id@b.org" };
  for (const to of ["x@y.org>\r\nRCPT TO:<evil@z.org", "x@y.org\nBcc: z@z.org", "<x@y.org>", ""]) {
    assert.throws(() => buildMessage({ ...base, to }), /invalid mail address/, JSON.stringify(to));
  }
  assert.throws(() => buildMessage({ ...base, to: "x@y.org", subject: "Hi\r\nBcc: z@z.org" }), /line break/);
});

test("non-ASCII headers become short encoded words; the body is base64 UTF-8", () => {
  const subject = "Подтвердите почту — это очень длинная тема письма для проверки переноса";
  const encoded = encodeHeader(subject);
  for (const word of encoded.split("\r\n ")) {
    assert.ok(word.length <= 75, word);
    assert.match(word, /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
  }
  const decoded = encoded.split("\r\n ").map((w) => Buffer.from(w.slice(10, -2), "base64").toString("utf8")).join("");
  assert.equal(decoded, subject);
  assert.equal(encodeHeader("Plain subject"), "Plain subject");

  const msg = buildMessage({ fromName: "Платформа", fromAddress: "a@b.org", to: "x@y.org", subject, text: "Ссылка:\n.https://x/ok", date: new Date(0), messageId: "id@b.org" });
  const [head, body] = msg.split("\r\n\r\n");
  assert.match(head, /^From: =\?UTF-8\?B\?.+\?= <a@b\.org>\r\n/);
  assert.match(head, /Content-Transfer-Encoding: base64/);
  assert.ok(body.split("\r\n").every((l) => l.length <= 76 && !l.startsWith(".")));
  assert.equal(Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8"), "Ссылка:\r\n.https://x/ok");
});

test("DATA payload is dot-stuffed and terminated", () => {
  assert.equal(dataPayload("a\r\n.b\r\n..c\r\n"), "a\r\n..b\r\n...c\r\n.\r\n");
  assert.equal(dataPayload(".start"), "..start\r\n.\r\n");
});

/** A tiny SMTP server: records commands, answers with the given codes (default success). */
function fakeServer({ ehlo = ["250-fake", "250 AUTH PLAIN LOGIN"], codes = {} } = {}) {
  const commands = [];
  let data = "";
  const server = net.createServer((socket) => {
    socket.write("220 fake ESMTP\r\n");
    let inData = false;
    let buf = "";
    socket.on("data", (chunk) => {
      buf += chunk.toString("latin1");
      if (inData) {
        const end = buf.indexOf("\r\n.\r\n");
        if (end < 0) return;
        data = buf.slice(0, end);
        buf = buf.slice(end + 5);
        inData = false;
        socket.write(`${codes.message ?? 250} queued\r\n`);
        return;
      }
      let i;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        commands.push(line);
        const verb = line.split(" ")[0].toUpperCase();
        if (verb === "EHLO") socket.write(`${ehlo.join("\r\n")}\r\n`);
        else if (verb === "AUTH") socket.write(`${codes.auth ?? 235} ok\r\n`);
        else if (verb === "MAIL") socket.write(`${codes.mail ?? 250} ok\r\n`);
        else if (verb === "RCPT") socket.write(`${codes.rcpt ?? 250} ok\r\n`);
        else if (verb === "DATA") {
          socket.write("354 go\r\n");
          inData = true;
        } else if (verb === "QUIT") socket.end("221 bye\r\n");
        else socket.write("502 no\r\n");
      }
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, commands, data: () => data })));
}

const config = (port, extra = {}) => ({ host: "127.0.0.1", port, secure: false, user: null, password: null, fromAddress: "no-reply@example.org", fromName: "Test", allowPlain: true, ...extra });

test("a message goes through a full SMTP conversation with authentication", async () => {
  const srv = await fakeServer();
  try {
    await sendSmtp(config(srv.port, { user: "user", password: "secret" }), "parent@example.org", "Тема", "Ссылка: https://x/ok");
    assert.deepEqual(srv.commands.map((c) => c.split(" ")[0]), ["EHLO", "AUTH", "MAIL", "RCPT", "DATA", "QUIT"]);
    assert.equal(srv.commands[1], `AUTH PLAIN ${Buffer.from("\u0000user\u0000secret").toString("base64")}`);
    assert.equal(srv.commands[2], "MAIL FROM:<no-reply@example.org>");
    assert.equal(srv.commands[3], "RCPT TO:<parent@example.org>");
    assert.match(srv.data(), /^From: Test <no-reply@example\.org>\r\nTo: parent@example\.org\r\n/);
  } finally {
    srv.server.close();
  }
});

test("plain SMTP without STARTTLS is refused for a remote host; failures carry only the code", async () => {
  const srv = await fakeServer();
  try {
    await assert.rejects(sendSmtp(config(srv.port, { allowPlain: false }), "a@b.org", "s", "t"), (e) => e instanceof SmtpError && e.step === "tls-required");
    assert.ok(!srv.commands.some((c) => c.startsWith("AUTH") || c.startsWith("MAIL")), "no credentials or mail over plain text");
  } finally {
    srv.server.close();
  }
  const rejecting = await fakeServer({ codes: { rcpt: 550 } });
  try {
    await assert.rejects(sendSmtp(config(rejecting.port), "a@b.org", "s", "t"), (e) => e instanceof SmtpError && e.code === 550 && !e.message.includes("a@b.org"));
  } finally {
    rejecting.server.close();
  }
});
