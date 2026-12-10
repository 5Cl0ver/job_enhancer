# Feature Specification: Calm and clear (051)

**Feature Branch**: `051-calm-redesign`
**Created**: 2026-12-01
**Status**: Draft. Plan only. Nothing is built until the owner has seen the mockup and says go.
**Input**: Owner, 2026-12-01: "The organization makes sense but looks ugly. I want the UI/UX design cleaner and the overall user experience of the whole app and its feel thought through … so I don't have to use too much brain power on it." Scope: the email section, settings (Me), the folders, and the overall feel of the app. Not the extension. Also consider more email connectors later.

## What is wrong today (research.md has the evidence)

The *organization* from 049 stays. What hurts is how it looks and how much reading it asks for:

1. **Too much small grey text.** About 41% of all text is the smallest size, and almost every card opens with 2–3 lines of grey instructions.
2. **Boxes inside boxes.** There are four different box looks (cards, bordered boxes, dashed boxes, rounded panels), often nested.
3. **No shared colours for meaning.** "Done", "needs you" and "careful" are drawn in about 400 one-off colours: two greens, several ambers, and a second stage-colour system in the Inbox.
4. **Every page is built a little differently.** Title sizes vary (three different ones), page widths vary (six), and headings vary (~15 styles), so the content jumps when you switch tabs.
5. **The Inbox asks you to think.**
   - Two scan boxes and two scan buttons sit above the content.
   - There are up to 9 sections, each with an explanation.
   - Each row has about 14 different action words and talks about "cards" instead of jobs.
6. **Me is long and uneven.**
   - The Profile page stacks 7 cards with about 60 fields and 5 differently labelled Save buttons.
   - Small settings each take a whole card.
   - Saving works three different ways.
7. **Folders are hard to see on a phone.**
   - The folder you're in is hidden inside Filters.
   - Rename and delete are tiny icons that only appear on hover.
   - A single job can't be moved from its own menu.
   - The select bar is the only black bar in the app.
8. **Email connect is a single fixed form.**
   - Gmail and Outlook say "one-click coming soon".
   - Outlook.com no longer accepts app passwords at all.
   - The provider list exists twice (app and server), so it can drift.

## User Scenarios & Testing

### User Story 1: One calm look everywhere (Priority: P1)

Whatever page I open, it looks like the same app:
- the same title size and page width;
- the same plain section headings;
- one kind of box;
- one green for "done", one amber for "needs you", one red for "problem";
- body text big enough to read without squinting;
- help text only where it helps, one line, with ⓘ for more.

**Why this priority**: this is most of the "ugly" feeling, and it fixes every page at once.

**Independent Test**: open Today, Find, My Jobs, Inbox, Me and a job page on computer and phone, one after the other. The title, width, headings and boxes don't jump, and no page has a paragraph of grey text before its first real item.

**Acceptance Scenarios**:
1. **Given** any page, **When** it loads, **Then** its title uses the one page-title style and its content uses one of the two widths: reading width for forms, settings and lists, or full width for boards.
2. **Given** a status anywhere (stage, saved, needs you, error), **When** it shows, **Then** it uses the shared meaning colours, never a one-off colour, and it reads correctly in light and dark.
3. **Given** a phone, **When** I tap any button or row, **Then** the target is at least 44px and inputs don't zoom the page.

### User Story 2: An Inbox I can clear without thinking (Priority: P1)

The Inbox shows only what needs me first. Each update reads as one sentence about a **job**, for example "Acme · Frontend Developer: move to **Interview**?", with one main button (**Yes**) and one quiet one (**Not this job**). After Yes, the row folds into a one-line "Moved to Interview · Undo" and then leaves. What the app already did for me is folded into **Done for you (6)**. Everything else is in **Other**: confirmations, recruiter messages, emails it looked at and hid. There is one **Check email** button; "look back 30 days" sits in its menu.

**Why this priority**: the owner named email first, and it is the busiest screen.

**Independent Test**: with a test inbox that has 3 unsure updates, 6 auto-moved and 4 confirmations, the page opens showing only the 3 questions at the top. Each one is cleared with one tap, Undo works, and the page then says "All caught up".

**Acceptance Scenarios**:
1. **Given** updates that need me, **When** I open Inbox, **Then** they are listed first under **Needs you**, and nothing above them except the page title and one Check email button with its "last checked" line.
2. **Given** an update, **When** I read its row, **Then** it names the company, the job and the change in one sentence, uses the word "job" (never "card", "board" or "tracker"), and offers at most one main and one quiet action, plus "Show email".
3. **Given** I press Yes or Not this job, **When** it succeeds, **Then** the row folds into a one-line result with Undo for about 8 seconds.
4. **Given** nothing needs me, **When** I open Inbox, **Then** I see "All caught up · last checked 9:14 AM" and the folded sections with their counts, not an empty screen of controls.
5. **Given** a job page, **When** I look at its emails, **Then** they use the same row and wording as the Inbox, and an empty job says "No emails yet" without implying a fault.

### User Story 3: Me feels like phone settings (Priority: P1)

Me is a short grouped list, like iPhone Settings. Each row has an icon, a name, and what it is set to now (for example "Email · Yahoo, connected" or "Follow-ups · after 7 days"). Tapping a row opens one short page.

- **The groups:**
  - **About me**: Profile, What I want, Answers.
  - **My documents**: Résumés, Cover letters.
  - **Connections**: Email, My AI, Job Catcher.
  - **Account**: Look, follow-ups, export, delete.
- **The long Profile page** becomes three short pages: Profile (contact and links), What I want (place, pay, remote, things to skip), and Answers (screening, sensitive, saved answers, boxes the app learned).
- **Saving works one way everywhere:**
  - Switches and choices save instantly and show a small "Saved ✓".
  - Typed fields have one Save per page, which appears in a bar at the bottom only when something has changed.
  - Leaving with unsaved changes asks first.

**Why this priority**: the owner named settings, and today it is the page that needs the most reading.

**Independent Test**: from Me, change follow-up days, switch Smart boost, and edit your phone number. Each takes at most 2 taps to reach. The first two save instantly with a tick. The phone number shows a Save bar, and leaving without saving asks first.

**Acceptance Scenarios**:
1. **Given** Me, **When** it opens, **Then** I see at most 4 groups of rows, each row showing its current value. Analytics and Tailored résumé are regular rows, not hidden under "More". Sign out appears once, at the bottom.
2. **Given** any Me page, **When** it opens, **Then** it has at most 3 sections and no card whose only job is to hold a link.
3. **Given** a switch or choice, **When** I change it, **Then** it saves at once and shows "Saved ✓", or shows an error and turns itself back.
4. **Given** typed fields, **When** I change one, **Then** a Save / Discard bar appears. Pressing Save shows Saved, or shows the error and keeps what I typed.
5. **Given** "Find a setting" at the top of Me, **When** I type "phone" or "follow", **Then** it jumps to the right row and highlights it.
6. **Given** Delete account or Disconnect email, **When** I press it, **Then** it sits last on its page under a separated heading, and asks me to confirm by naming what will go.

### User Story 4: Folders I can see and use on my phone (Priority: P2)

- **Which folder I'm in:** My Jobs shows it as a title chip, "Remote West ✕", on computer and phone. Tapping ✕ goes back to All jobs.
- **Each folder** shows its name, a count and a ⋯ menu (Rename, Delete). Rename happens in place. Delete says "the jobs stay in My Jobs".
- **Moving jobs:**
  - Every job's own menu and the job page have **Move to folder**, which opens a picker with search, recent folders first, and "Create 'Remote West'".
  - On a phone, a long-press starts picking jobs.
  - The pick bar uses the app's own colours.
  - After a move: "Moved 3 jobs to Remote West · Undo".
- **Naming:** "Folder" everywhere in the app, including bots' "Save into".

**Why this priority**: folders work today. This makes them visible and quick, mostly on the phone.

**Independent Test**: on a phone, create a folder, move one job from its own menu, then long-press to pick 3 jobs and move them. Open the folder and see its name at the top. Rename it from ⋯, then delete it. The jobs remain.

**Acceptance Scenarios**:
1. **Given** I'm viewing a folder, **When** the list shows, **Then** its name is visible at the top with a way back to All jobs, on phone and computer.
2. **Given** any job, **When** I open its menu, **Then** I can Move to folder without entering select mode.
3. **Given** a folder, **When** I want to rename or delete it, **Then** the control is visible without hovering and is at least 44px on phone.

### User Story 5: Connect any email the simple way (Priority: P2)

Connecting email starts with a picker:
- **Gmail**
- **Yahoo / AOL**
- **iCloud**
- **Other email**
- **Outlook / Hotmail**, shown honestly as "not yet: Microsoft needs a sign-in we haven't added".
- **Proton**, shown honestly as "forward job emails to a Gmail or Yahoo you connect".

Picking one shows that provider's own steps (numbered, with the direct link to make an app password), then the address and app-password fields. The picker and steps come from one list on the server, so adding a provider means one change. The engine behind it is split so that sign-in connectors (Google, Microsoft) or a forwarding address can be added later without touching the matching logic.

**Why this priority**: it covers most people today at $0 and with no Google or Microsoft review, and it opens the door to more connectors.

**Independent Test**: pick each provider and check that the steps and fields match it. Connect the test Yahoo account and scan, and get the same results as before the change.

**Acceptance Scenarios**:
1. **Given** the picker, **When** I choose Gmail, **Then** I see Gmail's numbered app-password steps (2-Step Verification needed) and the fields. Connecting works over the same secure path as Yahoo.
2. **Given** Outlook or Proton, **When** I choose it, **Then** I see an honest one-line explanation and the alternative, never a form that will fail.
3. **Given** an existing connected inbox, **When** this ships, **Then** it keeps working with no reconnect, and scan results are unchanged.

### User Story 6: Every other page matches (Priority: P3)

Find, Today, My Jobs, a job page, Job Catcher (the page in the app), Analytics and Admin move onto the same page frame, headings, rows, colours and save pattern, so nothing looks older than the rest.

**Independent Test**: a side-by-side screenshot sweep of every route on computer and phone shows no leftover old styles (raw colours, uppercase eyebrows, shadowed buttons, nested boxes).

### Edge Cases

- **Dark mode.** Every meaning colour and the pick bar must be readable in dark mode. It is checked separately, not assumed.
- **Very long names.** A long company, job or folder name is truncated with a way to read it in full (tap or hover). It never pushes buttons off the screen.
- **Slow or failed saves.** An instant-save switch that fails turns itself back and says why. A form keeps what was typed.
- **Old links and bookmarks.** Old links such as `/me/profile#answers` and `/email-updates` still land on the right page.
- **Gmail app passwords.** If Gmail refuses app passwords (a Workspace admin blocked them, or 2-Step is off), the error says exactly that in plain words.
- **No AI.** Everything here works with no AI at all.
- **The extension.** Job Catcher's side panel is out of scope. It must not break, but it isn't restyled here.

## Requirements

### Functional Requirements

- **FR-001**: The app MUST have one shared set of design values used by every page: colours for meaning (done, needs you, problem, info, and each job stage), text sizes, spacing, corner radius and the two page widths. No page may use one-off colours for meaning.
- **FR-002**: Every page MUST use one shared page frame: title, optional one-line purpose, at most one main action, and a fixed width. It MUST use one shared section heading style.
- **FR-003**: Lists MUST use one shared row look, and boxes MUST NOT be nested more than one level.
- **FR-004**: Body text MUST be the regular reading size. The smallest size is reserved for dates, counts and labels. Help text is at most one line, with more behind ⓘ.
- **FR-005**: Each screen MUST have at most one filled (main) button. Other actions are quiet buttons or links.
- **FR-006**: Inbox MUST open with **Needs you** first, then **Done for you** (folded, with a count), then **Other** (folded, with a count).
- **FR-007**: Each Inbox update MUST read as one sentence naming the company, the job and the change, with at most one main and one quiet action, plus Show email. After acting, it MUST fold into a one-line result with Undo.
- **FR-008**: Inbox MUST have a single Check email control, with "look back 30 days" as a secondary option in it, and an "All caught up" empty state showing when email was last checked.
- **FR-009**: The words the app shows MUST say "job", not card, board or tracker; "Folder", not collection or "save into"; and "Inbox" everywhere the email page is named.
- **FR-010**: Me MUST be a grouped list (at most 4 groups) of rows showing current values, with "Find a setting" search. Each row MUST open a page with at most 3 sections.
- **FR-011**: The Profile & answers page MUST be split into Profile, What I want and Answers pages. Old links MUST still land on the right page.
- **FR-012**: Saving MUST work one way. Switches and choices save instantly with a "Saved ✓" tick and roll back on failure. Typed fields have one Save per page, in a bar that appears only after a change, with Discard. Leaving with unsaved changes asks first.
- **FR-013**: Destructive actions (delete account, disconnect email, delete folder) MUST sit last in a separated section and confirm by naming what will be removed or what stays.
- **FR-014**: My Jobs MUST show the current folder visibly, with a one-tap way back to All jobs, on phone and computer.
- **FR-015**: Each folder MUST have an always-visible ⋯ menu with Rename (in place) and Delete (with Undo). Every job MUST offer Move to folder from its own menu and from the job page.
- **FR-016**: Phone MUST support long-press to start picking jobs, and the pick bar MUST use the app's own colours.
- **FR-017**: Connecting email MUST start with a provider picker built from one server-side provider list. Each provider shows its own numbered steps. Providers that can't work (Outlook.com, Proton) show an honest explanation and alternative instead of a form.
- **FR-018**: Gmail, iCloud, Yahoo, AOL and any standard mail server with an app password MUST connect through the existing secure path. Existing connected inboxes MUST keep working without reconnecting.
- **FR-019**: The email engine MUST read mail through one replaceable "mail source", so that sign-in connectors or forwarding can be added later without changing how emails are classified and matched. This MUST NOT change any scan results.
- **FR-020**: Everything in this spec MUST work on phone with the same features as computer, in light and dark, with no AI.
- **FR-021**: Before any page is rebuilt, the owner MUST see and approve a clickable mockup of the new look (at least Inbox, the Me list, and My Jobs inside a folder, on phone and computer).

### Key Entities

- **Design values**: the shared colours (by meaning), text sizes, spacing, radius and widths that every page reads.
- **Email provider**: a name, how it connects (app password, sign-in, forward, or not yet), server settings, and the numbered steps shown to the user. It is kept in one list on the server.
- **Mail source**: the one replaceable reader of a mailbox (today: mail server + app password). Everything after it is unchanged.
- **Folder**: unchanged (name, count, default). This spec changes only how folders are shown and moved.

## Success Criteria

### Measurable Outcomes

- **SC-001**: The share of text drawn at the smallest size falls from about 41% to under 15%. One-off meaning colours fall from about 400 to 0.
- **SC-002**: Every page uses one of 1 title style and 2 widths, down from 3 title sizes and 6 widths.
- **SC-003**: Inbox shows at most 2 controls above the first update (down from 2 boxes with ~5 controls). Each update offers at most 3 actions (down from up to ~6). The test inbox is cleared in one tap per update.
- **SC-004**: Any Me setting is reachable in at most 2 taps from Me. The Profile area goes from 1 page with 5 Save buttons to 3 pages with at most 1 Save each.
- **SC-005**: On a phone, moving one job into a folder takes at most 3 taps (job menu → Move to folder → pick), and the current folder's name is always visible.
- **SC-006**: Gmail, iCloud, Yahoo, AOL and other-server users can connect from the picker with no "coming soon" text. Existing inboxes keep scanning with identical results.
- **SC-007**: The owner looks at the mockup and the finished screens and says they feel cleaner and need less thinking. This is the real bar.

## Assumptions

- The 049 organization (Today, Find, My Jobs, Inbox, Me, and what lives where) stays. This spec changes looks, wording and flow inside it, not the map.
- The visual direction (neutral tone, accent colour, density) is chosen by the owner from the mockup. The plan offers a default: a warm-neutral base with the current indigo accent, softened.
- Gmail sign-in (one-click), Outlook via Microsoft sign-in, and a forwarding address are **later specs**. They need owner decisions (Google's "unverified app" screen, a domain for forwarding). This spec only builds the seam for them.
- The Job Catcher side panel is not restyled here. The owner hasn't looked at it yet.
- Internal names in code and the API (for example "collection") stay as they are, for the extension and the AI connector. Only words shown to people change.
- Builds happen one area per PR, after the owner says go on the mockup.
