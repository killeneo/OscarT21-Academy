# ADR 0006: Chat between a parent and a specialist on a request

Status: implemented 2026-11-29 at the product owner's request. The product spec (5.3) prefers a request form for the
MVP and calls chat an alternative; the owner chose to add chat on top of requests, and requests stay the way to start
a contact.

## Decisions

1. **Bound to a request.** There is no free messaging between users. A chat belongs to one `service_requests` row,
   and only its two sides can read or write: the parent who sent it and the owner of the addressed profile. Access
   is derived from the request on the server for every call; everyone else gets `404`, the same as for an unknown
   id, including moderators and administrators on these routes.
2. **When it is open.** It opens when the specialist accepts the request. It is writable while the request is
   `accepted` (and in the future payment statuses), and read-only once the request is completed or cancelled. A
   request declined or cancelled before acceptance never had a chat. Nobody can write while either account is
   suspended.
3. **Editing and deleting.** Authors can edit and delete their own messages while the chat is open. An edit is
   marked "edited"; earlier versions are not kept. A deleted message keeps a tombstone ("message deleted") so
   answers to it stay in place. Its text is cleared in the database, and its files are removed from storage.
4. **Answers.** A message can answer another message of the same request. A composite foreign key enforces this.
5. **Attachments.** Up to 3 files per message and 100 per request. The rules are the same as for qualification
   documents (ADR 0002):
   - PDF, JPEG or PNG only, detected from the content; PDFs with active content are refused;
   - at most 10 MB per file;
   - stored in private storage under `DOCUMENT_STORAGE_DIR/chat`, named by row id;
   - always served as a sandboxed download.

   A file is uploaded first and is visible only to its uploader until it is sent with a message. Unsent uploads
   older than a day are removed on that user's next upload.
6. **Delivery by polling, no new dependency.** The page polls `GET /api/requests/{id}/messages?after=<seq>`. It
   polls every 5 s while the tab is visible and in use, every 30 s after 2 minutes idle, and not at all in a hidden
   tab. Every insert, edit and deletion takes a new value from `request_message_seq`, so one cursor delivers all
   three kinds of change. SSE or WebSockets need long-lived connections that the planned Vercel hosting handles
   poorly; the API contract stays usable if delivery changes later.
7. **Notifications.** A new message notifies the other side (`request_message`, ADR 0004), at most once while an
   earlier one is unread. Reading the chat marks it read. The notification and the e-mail carry no text, only a link
   to `/{lang}/requests/{id}#chat`.
8. **Moderators and administrators** read chats (read-only) on `/{lang}/moderation/requests`:
   - The list shows only the request date, the specialist's public name, the status and the message count.
   - Opening a chat requires a reason (5–500 characters). `POST /api/moderation/requests/{id}/chat` writes
     `audit_events` (`request_chat.view`: actor, the parent as target, the request id, the reason) before it returns
     anything.
   - Staff downloads of chat files are audited too (`request_attachment.view`).
   - Staff cannot open a conversation they take part in. They never see the parent's phone here.
   - The chat tells both sides that a moderator may read it when checking a complaint.
9. **Limits.**
   - Per user: 30 messages per 10 minutes, 60 edits or deletions per hour, 30 uploads per hour, 1200 reads per hour.
   - Per request: 200 messages a day.
   - Message text: up to 2000 characters; line breaks are kept, control characters refused. It is shown as plain
     text (no HTML, no automatic links).
   - Texts and file names are never logged.

## Accessibility

- Messages are an ordered list, each an `article` named by its author, with a `<time>` element.
- New incoming messages are announced through a separate polite live region ("New message from …"), so a screen
  reader does not reread the whole list on every poll.
- Enter adds a line and Ctrl/Cmd+Enter sends; there is a visible Send button.
- Focus stays in the field after sending. It returns to the message after an edit or deletion. Escape cancels an
  edit or an answer.
- Errors use `role="alert"` and are linked to the field. The remaining-characters counter appears and is announced
  near the limit.
- The moderator view moves focus to the chat heading after it opens.

## Data and retention (open)

Messages may contain personal data even though the form asks not to write a child's full name or diagnoses. They are
deleted with the request, which is deleted with the parent's account or the specialist's profile. No retention period
is set for closed chats yet: like documents (ADR 0002), this needs the legal review for the launch jurisdiction.
Attachments are not scanned for malware (same accepted risk as ADR 0002).

## Rollback

Migration `0015` is additive and documents its rollback in its header (drop the three tables and the sequence, delete
`request_message` notifications, restore the kind check of `0014`). The new routes and pages can be removed without
touching older ones:
- `/api/requests/{id}/messages*`
- `/api/requests/{id}/attachments*`
- `/api/moderation/requests/{id}/chat`
- `/{lang}/requests/{id}`
- `/{lang}/moderation/requests*`

The request list loses only its "Messages" link.
