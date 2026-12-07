// Unit tests for the request chat rules. Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { canWrite, chatVisible, parseAttachmentIds, parseBody, parseCursor, parseModerationReason, parseNewMessage, shouldNotify, snippet } from "../lib/requests/chat.ts";
import { notificationPath } from "../lib/notifications/kinds.ts";

const ID = "3f2b8c1e-5d4a-4e6b-9c7d-1a2b3c4d5e6f";
const ID2 = "4f2b8c1e-5d4a-4e6b-9c7d-1a2b3c4d5e6f";

test("the chat is writable only while the accepted request is in progress", () => {
  assert.equal(canWrite("accepted"), true);
  for (const s of ["new", "sent", "in_review", "declined", "cancelled", "completed", "refund"]) assert.equal(canWrite(s), false, s);
});

test("the chat exists only for a request that was accepted at some point", () => {
  assert.equal(chatVisible("sent", false), false);
  assert.equal(chatVisible("in_review", false), false);
  assert.equal(chatVisible("declined", false), false);
  assert.equal(chatVisible("cancelled", false), false, "cancelled before acceptance");
  assert.equal(chatVisible("cancelled", true), true, "cancelled after acceptance: read-only history");
  assert.equal(chatVisible("completed", true), true);
  assert.equal(chatVisible("accepted", true), true);
});

test("message text keeps line breaks, trims, and refuses control characters and oversize text", () => {
  assert.equal(parseBody("  a  \r\n\r\n\r\n\r\nb\t\tc  "), "a\n\nb c");
  assert.equal(parseBody(undefined), "");
  assert.equal(parseBody("x\u0000"), null);
  assert.equal(parseBody("x\u0007y"), null);
  assert.equal(parseBody(5), null);
  assert.equal(parseBody("я".repeat(2000)), "я".repeat(2000));
  assert.equal(parseBody("я".repeat(2001)), null);
  assert.equal(parseBody("😀".repeat(2000))?.length, 4000, "the limit counts characters, not UTF-16 units");
});

test("a new message needs text or a file; answers and files are validated ids", () => {
  assert.deepEqual(parseNewMessage({ body: "Hi" }), { body: "Hi", replyToId: null, attachmentIds: [] });
  assert.deepEqual(parseNewMessage({ attachmentIds: [ID] }), { body: "", replyToId: null, attachmentIds: [ID] });
  assert.deepEqual(parseNewMessage({ body: "Hi", replyToId: ID.toUpperCase() }), { body: "Hi", replyToId: ID, attachmentIds: [] });
  assert.equal(parseNewMessage({ body: "  " }), null);
  assert.equal(parseNewMessage({}), null);
  assert.equal(parseNewMessage(null), null);
  assert.equal(parseNewMessage({ body: "Hi", replyToId: "x" }), null);
  assert.equal(parseNewMessage({ body: "Hi", replyToId: 5 }), null);
  assert.equal(parseAttachmentIds([ID, ID]), null, "duplicates");
  assert.equal(parseAttachmentIds([ID, ID2, ID, ID2]), null, "more than 3");
  assert.equal(parseAttachmentIds(["x"]), null);
  assert.equal(parseAttachmentIds(ID), null);
  assert.deepEqual(parseAttachmentIds(undefined), []);
});

test("poll cursors are non-negative integers", () => {
  assert.equal(parseCursor(null), "0");
  assert.equal(parseCursor(""), "0");
  assert.equal(parseCursor("0042"), "42");
  assert.equal(parseCursor("-1"), null);
  assert.equal(parseCursor("1e3"), null);
  assert.equal(parseCursor("1".repeat(19)), null);
  assert.equal(parseCursor("1 OR 1=1"), null);
});

test("a moderator's reason is required, one line, 5 to 500 characters", () => {
  assert.equal(parseModerationReason("Complaint #12"), "Complaint #12");
  assert.equal(parseModerationReason("  a\n b  c "), "a b c");
  assert.equal(parseModerationReason("abc"), null);
  assert.equal(parseModerationReason("x".repeat(501)), null);
  assert.equal(parseModerationReason(undefined), null);
});

test("a burst of messages gives one notification; snippets are short; links lead to the chat", () => {
  assert.equal(shouldNotify(false), true);
  assert.equal(shouldNotify(true), false);
  assert.equal(snippet("a\n\nb"), "a b");
  assert.equal([...snippet("я".repeat(200))].length, 120);
  assert.ok(snippet("я".repeat(200)).endsWith("…"));
  assert.equal(notificationPath("request_message", "ru", ID), `/ru/requests/${ID}#chat`);
  assert.equal(notificationPath("request_message", "ru", null), "/ru/requests");
  assert.equal(notificationPath("request_message", "ru", "../x"), "/ru/requests");
});

test("translation targets follow the interface language; Karakalpak falls back to Uzbek", async () => {
  const { targetFor, sameLanguage, dailyLimit } = await import("../lib/translate/langs.ts");
  assert.deepEqual(targetFor("ru"), { provider: "ru", html: "ru", fallback: false });
  assert.deepEqual(targetFor("uz-cyrl"), { provider: "uzbcyr", html: "uz-Cyrl", fallback: false });
  assert.deepEqual(targetFor("ky"), { provider: "ky", html: "ky", fallback: false });
  assert.deepEqual(targetFor("kk"), { provider: "kk", html: "kk", fallback: false });
  assert.deepEqual(targetFor("kaa"), { provider: "uz", html: "uz", fallback: true });
  assert.equal(targetFor("de"), null);
  assert.equal(sameLanguage("ru", "ru"), true);
  assert.equal(sameLanguage("uz", "uzbcyr"), false, "Latin Uzbek is not the Cyrillic target");
  assert.equal(sameLanguage(null, "en"), false);
  assert.equal(dailyLimit(undefined), 2000);
  assert.equal(dailyLimit("50"), 50);
  assert.equal(dailyLimit("-1"), 2000);
});
