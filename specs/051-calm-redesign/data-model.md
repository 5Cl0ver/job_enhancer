# Data model: Calm and clear (051)

**No database migration.** Everything here is front-end structure, plus one read-only API addition and an internal backend seam.

## 1. Design tokens (frontend/src/globals.css)

| Group | Tokens | Notes |
|---|---|---|
| Surfaces | background, foreground, card, popover, muted, border, input, ring | re-tuned values, same names |
| Accent | primary, primary-foreground, accent | indigo kept, chroma lowered |
| Meaning (new) | success, warning, info, each with `-foreground` and `-soft` | replaces raw emerald/green/amber/sky/blue |
| Problem | destructive, destructive-soft | `-soft` is new |
| Stages (new) | stage-saved, stage-applied, stage-interview, stage-offer, stage-rejected, stage-closed | read by `lib/stageStyle.ts` only |
| Type | text-meta (12), text-body (14), text-section (16/600), text-page (24/600) | via `@theme` font-size tokens |
| Layout | radius (0.5rem), page-read (44rem) | |

**Rule**: a lint check (a grep in CI) fails on `(text|bg|border)-(red|green|emerald|amber|sky|blue|rose|teal|violet)-\d` in `src/**/*.tsx` outside `components/ui/`.

## 2. Inbox grouping (derived, no storage)

Each DetectedEvent already carries its state. The new sections are computed on the client from the same `/v1/email/events`, `/new` and `/looked-at` data:

| Section | Rows (existing states) |
|---|---|
| Needs you | unresolved events needing an answer: unsure job match, "waiting for your click", needs-answer questions, new emails on your jobs |
| Done for you | auto-moved events (auto_applied, undoable) |
| Other | confirmations, recruiter messages, looked-at-not-shown, hidden/dismissed |

The exact state → section function lives in `lib/inboxSections.ts` (pure, unit-tested) and replaces the per-section filters in `EmailUpdatesPage.tsx`.

## 3. Me structure (routes)

| Group | Row | Route | Current value shown |
|---|---|---|---|
| About me | Profile | /me/profile | name you go by |
| | What I want | /me/wants (new) | place · remote · min pay |
| | Answers | /me/answers (new) | "N saved answers" |
| My documents | Résumés | /me/resumes | main résumé name |
| | Cover letters | /me/letters | "N letters" |
| | Tailored résumé & letter | /ai-apply | none |
| Connections | Email | /me/email | "Yahoo · connected" / "Not connected" |
| | My AI | /me/ai | "Smart boost on" / "Off" |
| | Job Catcher | /me/job-catcher | "Connected on 1 computer" |
| Account | Account & data | /me/account | none |
| | Analytics | /analytics | none |

**Redirects:**
- `/me/profile#looking-for` → `/me/wants`
- `/me/profile#answers`, `#screening` and `#taught` → `/me/answers`
- `#resume` and `#languages` → `/me/resumes#details`

"Find a setting" index: `lib/settingsIndex.ts`, a static `{label, keywords[], route, anchor}[]`.

## 4. Email provider (server, existing `ProviderInfo` extended)

| Field | Type | New? |
|---|---|---|
| provider | str (yahoo, aol, icloud, gmail, outlook, proton, imap) | |
| name | str (shown) | |
| connect_method | `app_password` \| `oauth` \| `forward` \| `not_yet` | `not_yet` is new (outlook until 053) |
| imap_host, imap_port | str?, int? | |
| needs_host | bool | |
| steps | list[str], numbered plain steps | new |
| app_password_url | str?, direct link | new |
| note | str?, one honest line (e.g. "2-Step Verification must be on") | new |
| order | int, picker order | new |

**Validation**: connecting with `not_yet` or `forward` returns 400 with a plain message.

## 5. Mail source (backend, internal)

```
MailSource (Protocol)
  kind: "imap"
  sync(cursors, opts) -> SyncResult      # same type email_sync returns today
  fetch_one(ref) -> EmailMessage | None  # same as email_view's re-fetch
mail_source_for(account) -> MailSource   # factory on account.auth_type/provider
```

- The only implementation is `ImapAppPasswordSource` (it decrypts the secret and wraps `email_sync.sync_mailbox` / `fetch_refs`).
- No change to `EmailAccount`, `EmailFolderState` or `DetectedEvent`.
