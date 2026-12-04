# ADR 0007: Machine translation of chat messages

Status: implemented 2026-11-29 at the product owner's request. The provider was chosen by the owner (Yandex). The
transfer of message texts to the provider still needs the legal review before it is switched on in production.

## Context

Parents and specialists may not share a language. The interface already has five locales (ru, uz, uz-cyrl, kaa, en).
Every machine-translation provider receives the text it translates. Chat messages can contain personal data
(ADR 0006).

Providers compared on 2026-11-29, from their published language lists:

| Provider | Uzbek (Latin) | Uzbek (Cyrillic) | Karakalpak | Price |
|---|---|---|---|---|
| Yandex Translate | `uz` | `uzbcyr` | no | about $4.10 per 1M characters, excl. VAT |
| Google Cloud Translation | `uz` | no separate code | no | not compared |
| Microsoft Translator | `uz` | no separate code | no | not compared |

An LLM API (Claude) was also offered and declined by the owner.

## Decisions

1. **Provider: Yandex Cloud Translate API v2.** It is called with plain `fetch`, so there is no new dependency, and
   authenticated with a service-account API key. Configuration:
   - `TRANSLATION_PROVIDER=yandex`, `YANDEX_TRANSLATE_API_KEY`, `YANDEX_FOLDER_ID`;
   - without a key, the button is hidden;
   - `TRANSLATION_PROVIDER=fake` is for development and tests only. It returns `[lang] text` without any network
     call and is refused in production.
2. **On demand only.** A "Translate" button sits on the other side's messages. Nothing is translated automatically,
   and the chat says which service receives the text. Only the message text and the target language are sent: no
   names, ids or request data.
3. **Target language = the reader's interface language.** The `uz-cyrl` locale maps to `uzbcyr`. No provider has
   Karakalpak, so `kaa` readers get Uzbek (Latin), and the label says so.
4. **Access is the chat's** (ADR 0006): only the two sides of the request, also in read-only chats. Everyone else
   gets `404`, including staff. Deleted messages are not translated. Route:
   `POST /api/requests/{id}/messages/{messageId}/translate`.
5. **Cache.** `request_message_translations` (migration `0016`) keeps one row per message and language, so each
   text is paid for once.
   - A translation is a copy of the message, so it is deleted when the message is edited or deleted, and with the
     message.
   - The cache is written only if the message did not change while the provider answered.
6. **Limits.**
   - 60 translations per hour per user.
   - `TRANSLATION_DAILY_LIMIT` paid calls per day for the whole server (default 2000); cached results don't count.
   - The provider call times out after 8 s.
   - Texts and translations are never logged; on failure only the HTTP status is logged.
7. **Accessibility.**
   - The button has `aria-expanded` and `aria-controls`, and toggles between "Translate" and "Show original".
   - The translation appears in a polite live region, below the original, labelled "Machine translation".
   - The translated text carries the `lang` attribute of its language, so screen readers pronounce it correctly.

## Open

- Legal review of sending message texts to the provider, and of where it processes them, for the launch jurisdiction.
- Retention of cached translations follows the messages (ADR 0006), which is not set yet either.
- Karakalpak: switch from the Uzbek fallback when a provider adds it.

## Rollback

Unset `TRANSLATION_PROVIDER`: the button disappears and nothing is sent anywhere. To remove the feature entirely:
- `DROP TABLE request_message_translations;` (migration `0016` header);
- remove `lib/translate/`, the `translate` route, and the `onTranslate` parts of `components/request-chat.tsx`.
