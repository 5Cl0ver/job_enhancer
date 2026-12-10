# Research: Calm and clear (051)

Evidence comes from a read-only audit of `frontend/src` on main (2026-12-01) and web research on settings, inbox, folder and calm-UI patterns, plus email connectors. Full notes were kept privately; this file holds the decisions.

## R1. Why it looks "ugly": the measured causes

| Cause | Measured |
|---|---|
| Small grey text | text-xs 470 of ~1,150 sized texts (41%); text-muted-foreground 746 uses |
| One-off meaning colours | ~400 raw palette classes (amber 177, emerald 77, green 45, red 24, sky 22 …); no success/warning/info tokens; a second stage-colour map in the Inbox |
| Mixed component generations | Card is the new shadcn style (ring, no shadow); Button is the old style (shadow, ring-offset); hand-made boxes use `border` |
| Box looks | `<Card>` 64, plus hand-made `rounded-lg border` 129, `rounded-md border` 69, `rounded-xl border` 28, dashed 29 |
| Page frame | PageHeader used on 5 routes; 12 hand-rolled h1s in 3 sizes; 6 page widths |
| Headings | ~15 h2 variants, 7 h3 variants, 2 uppercase eyebrow styles |

**Decision**: fix the base first (tokens + 6 primitives), then move pages onto it. **Rationale**: changing tokens and primitives fixes most screens at once; restyling page by page would drift again. **Alternatives**: a page-by-page polish, rejected because it repeats 049's drift; a new component library, rejected because shadcn + Tailwind v4 are fine and only used inconsistently.

## R2. Tokens

**Decision**:
- **Values:** OKLCH values in `globals.css` under `:root` and `.dark`, exposed via `@theme inline`.
- **New meaning tokens:** `--success`, `--warning`, `--info`, each with a `-foreground` and a `-soft` (tinted background) variant.
- **Stage tokens:** `--stage-saved|applied|interview|offer|rejected|closed`.
- **Single sources:** `lib/stageStyle.ts` becomes the only stage map and reads these tokens; the Inbox `LOOK` map is deleted.
- **Type scale:** meta 12, body 14 (desktop) / 16 (phone inputs), section 16 semibold, page 24 semibold. Weights 400/500/600 only.
- **Spacing:** 4-based.
- **Radius:** one `--radius` of 0.5rem.
- **Widths:** `--page-read: 44rem` and full width.
- **Default palette:** a warm neutral (stone-like, hue ~75, very low chroma) with the existing indigo accent softened (lower chroma), so it feels calmer but is still recognisable. Dark background is not pure black (L≈0.17).

**Rationale**: these follow the shadcn token model already in the repo, the Radix 12-step meaning of steps, and Linear's practice of generating a theme from base, accent and contrast in a perceptual space.

**Alternatives**: keep cool grey (fine; offered in the mockup as option B); a Tailwind palette per state, which is the current problem.

## R3. Primitives (one of each)

**Decision**: `Page` (title, purpose, one action, width), `Section` (plain heading + optional action), `Row` (leading icon, title, sub-line, trailing value or action; ≥44px on phone), `SettingRow` (label, one-line hint, control, Saved tick), `StatusChip` (meaning tokens only), `SaveBar` (sticky Save/Discard when dirty, with a guard when leaving), `EmptyState` (already exists and is restyled), and `ActionMenu` (⋯).

Button moves to the new shadcn style: no shadow, same radius family as Card.

**Rule**: one box level. A Section's content is either Rows (separated by hairlines inside one Card) or one Card, never cards inside cards.

## R4. Saving

**Decision**: follow GitHub Primer's saving rules.
- Toggles, segmented controls and single selects save instantly and show "Saved ✓" for about 2 seconds, rolling back on error.
- Text inputs and multi-field forms use one SaveBar per page, which appears only when something has changed.
- Never mix the two in one form.
- Keep typed input on failure.
- Ask before leaving with unsaved changes, using a react-router `useBlocker` plus `beforeunload`.

**Rationale**: the owner's report history is full of "did it save?" bugs (050 B). One rule removes the guesswork.

## R5. Inbox

**Decision**:
- **Sections:** Needs you (open), Done for you (folded, with a count, Undo per row), Other (folded: confirmations, recruiter messages, looked-at-not-shown, hidden).
- **Row:** one sentence, "Company · Job: move to **Interview**?". The main action is **Yes**; the quiet action is **Not this job** (which opens the existing job picker: pick another job / not a job update / add as new job); plus Show email.
- **After acting:** the row folds to "Moved to Interview · Undo" for 8 seconds.
- **Checking:** one **Check email** split button (menu: Look back 30 days, Email settings) with a "last checked" line.
- **Auto-move switch:** moves to Me → Email.
- **Approve all:** only when every waiting row is high-confidence (an existing confidence field). Otherwise it is hidden.

**Rationale**: the HEY Screener / split-inbox pattern and Simplify's approve/decline suggestions. Undo beats confirm dialogs.

**What stays**: all backend endpoints (`/events/*/apply|resolve|link|dismiss|undo|keep`). This is a front-end regrouping only. The section a row belongs in is computed from the existing event fields; R5a lists the mapping in `data-model.md`.

## R6. Me

**Decision**:
- **Me hub:** an iOS-style grouped list in 4 groups (About me, My documents, Connections, Account). Each row shows its current value from existing queries. Analytics and Tailored résumé become rows. "Find a setting" uses a static index of setting labels → route + anchor.
- **Profile split into three pages:**
  - `/me/profile` → Profile (contact, links, name you go by)
  - `/me/wants` → What I want (LookingFor)
  - `/me/answers` → Answers (screening + sensitive + saved + taught boxes, with résumé details and languages moving to My documents → Résumés)
  - Old anchors (`/me/profile#answers` etc.) redirect.
- **Account:** becomes SettingRows: Look, Follow-ups, Getting started, Export, then a Danger section (Delete account).
- **Report a problem:** stays only in the sidebar foot and the phone top bar.
- **My AI:** order fixed (what it does, then Connect steps), one "optional" line, and the link-only card removed.

## R7. Folders

**Decision**:
- **Current folder:** shown as a chip next to the My Jobs title ("Remote West ✕") on both sizes. On phone, a horizontal folder chip row replaces the hidden Filters select (the unused chip layout in CollectionSidebar is reused).
- **Folder actions:** the ⋯ ActionMenu on each folder (sidebar and Folders page) holds Rename (inline) and Delete (Undo toast that says "jobs stay in My Jobs").
- **Moving:** "Move to folder" in JobActions and in the KanbanCard menu, opening the existing MoveToDialog (gaining search and recent-first). On phone, long-press (500ms) on a row enters select mode. SelectBar is restyled with primary/card tokens.
- **Colour dots:** deferred. They would need a migration and the owner didn't ask; this can be revisited after the mockup.

## R8. Email connectors

| Provider | Today | Fact | Decision for 051 |
|---|---|---|---|
| Yahoo, AOL | IMAP + app password | works | keep |
| iCloud | preset | IMAP + app-specific password, 2FA required | keep, with better steps |
| Gmail (personal) | flagged "oauth", connects via app password | app passwords work with 2-Step on; Workspace can block | **app password with honest steps**; drop "coming soon" |
| Outlook.com / Hotmail | flagged "oauth", app-password form | Microsoft removed app-password IMAP; OAuth2 required | **show "not yet"** plus the alternative; no failing form |
| Proton | FORWARD | needs paid Bridge on the desktop; impossible server-side | show "forward job emails to a Gmail/Yahoo you connect" |
| Other | generic IMAP host | works | keep |

**Decision**:
- **One provider list:** the server's `email_providers.py` is the only list. A new `GET /v1/email/providers` returns the picker, including the steps, and the client copy in `EmailConnectCard` is deleted.
- **Mail source seam:** add a `MailSource` protocol (`sync(cursors, opts)` and `fetch_one(ref)`) with one `ImapAppPasswordSource` that wraps today's `email_sync` / `email_view` calls. The three direct callers (`api/v1/email.py` scan, `email_recheck`, `email_view`) go through `mail_source_for(account)`. There is no behaviour change, and a parity test proves it.
- **Later specs (need the owner):**
  - 052: Gmail sign-in (gmail.readonly, Google app in production unverified, ≤100 users, warning screen explained).
  - 053: Outlook via Microsoft Graph Mail.Read.
  - 054: a forwarding address (needs a domain).
  - Aggregators (Nylas, Unipile) are rejected because they aren't $0.

## R9. Mockup before build

**Decision**: one private clickable HTML artifact with the proposed tokens.
- **Screens:** Inbox, the Me hub, the Me → Profile page with the SaveBar, and My Jobs inside a folder with Move to folder. Each is shown at phone and computer size, with light/dark and option A/B (warm or cool neutral) toggles.
- **Data:** invented sample data only.
- **Gate:** the owner picks a direction or asks for changes. Only then do tokens get built. Claude Design or Figma stay optional if the owner wants a canvas.

**Rationale**: it is the fastest feedback, nothing has to be kept in sync, and it works on the phone.

## R10. Build order

The build is split into 6 PRs after the go:
1. **A: Tokens + primitives**, then the whole app is moved onto the tokens: raw colours replaced, Button restyled, Page/Section on every route. Low risk; visible everywhere.
2. **B: Inbox.**
3. **C: Me.**
4. **D: Folders.**
5. **E: Email connect picker + mail source seam.**
6. **F: The remaining pages** (Find, Today, job page, Job Catcher page, Analytics, Admin) moved onto Row/SettingRow, plus a screenshot sweep.

B–E can run in parallel after A. Each PR gets one review and one re-check.
