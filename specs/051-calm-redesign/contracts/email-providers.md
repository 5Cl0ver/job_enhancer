# API contract: email providers (051 E)

## GET /v1/email/providers  (new, auth required, read-only)

Response 200:
```json
[
  {
    "provider": "gmail",
    "name": "Gmail",
    "connect_method": "app_password",
    "imap_host": "imap.gmail.com",
    "imap_port": 993,
    "needs_host": false,
    "steps": [
      "Turn on 2-Step Verification for your Google account.",
      "Open App passwords and make one named Job Enhancer.",
      "Paste the 16-letter password below."
    ],
    "app_password_url": "https://myaccount.google.com/apppasswords",
    "note": "Work or school Gmail may block this. If it does, ask your admin or use a personal address.",
    "order": 1
  },
  {
    "provider": "outlook",
    "name": "Outlook / Hotmail",
    "connect_method": "not_yet",
    "note": "Microsoft needs a sign-in we haven't added yet. Forward job emails to a Gmail or Yahoo you connect.",
    "order": 5
  }
]
```
- The list is ordered by `order`. The frontend renders the picker and steps only from this response.
- There are no secrets and nothing user-specific, so it is cacheable for 1 hour.

## GET /v1/email/provider?address=  (existing, unchanged shape plus the new fields)

## POST /v1/email/connect  (existing)
- New: 400 `{"detail": "Outlook can't connect yet. …"}` when the detected provider's `connect_method` is `not_yet` or `forward` and no IMAP host is given.
- Existing connected accounts are unaffected.

## Internal: MailSource (not an HTTP API)

Defined in `data-model.md` §5.

**Parity requirement**: for a recorded IMAP fixture, `ImapAppPasswordSource.sync` yields messages identical to the current `email_sync.sync_mailbox`, and `detect_events` produces identical events.
