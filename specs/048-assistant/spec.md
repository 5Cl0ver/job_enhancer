# Feature Specification: Assistant (048)

**Feature Branch**: `048-assistant`
**Created**: 2026-11-30
**Status**: Draft
**Input**: Owner: it should feel like talking to my bot — "hey, apply to this job for me" — and it just knows what I need. Free-form talk needs an AI, so: one engine (046, 045, 047, 044), two ways in — an **Ask bar** that works with no AI, and **chat** when the user connects an AI.

## User Scenarios & Testing

### User Story 1 — Ask bar, no AI (Priority: P1)

A bar at the top of the app and panel (phone: bottom). I type or tap: "find IT support near me", "apply to the Acme job", "build my résumé for this", "what needs me?", "how did my bots do today?". It understands a fixed set of plain commands with autocomplete (jobs, companies, bots, places from my data) and does them — or shows the right screen with everything filled in. It always shows what it's about to do before doing anything that changes things.

**Acceptance**: each supported command works from text and from its suggestion chip; unknown text shows the closest commands; nothing that changes data runs without a confirm tap.

### User Story 2 — Chat with my AI (Priority: P2)

If I connect an AI (Claude via the existing connector, or another assistant that supports the same tools), I can just talk: "apply to the two best ones from this morning". The AI uses the same actions as the buttons; I see each action as a card ("Starting Apply for me: Acme — Help Desk Analyst"), and anything that sends, applies or deletes still needs my tap.

**Acceptance**: every engine action is available as a tool; the AI never submits applications or changes profile facts without a user confirmation recorded in the app.

### User Story 3 — It knows me (Priority: P1)

The assistant (both ways in) answers from my data: profile, answer bank, résumé types, skill inventory, saved jobs and history — e.g. "Which jobs did I skip for pay?" "What did I answer for sponsorship?" — and offers to fix things ("Your profile has no start date — add one?").

### User Story 4 — Daily check-in (Priority: P2)

Each morning the assistant's card says: new bot finds, what needs me, applications waiting on me, follow-ups due — each with one-tap actions.

## Requirements

- **FR-001**: An **action layer** MUST expose every user action once (find/run bot, keep/skip, build résumé, write letter, apply for me, continue/OK/fix, mark applied, set status, answer a question, add a fact) — used by buttons, the Ask bar and AI tools alike.
- **FR-002**: The Ask bar MUST parse a fixed command grammar (no AI) with entity autocomplete from the user's own data, and confirm before any change.
- **FR-003**: The MCP connector MUST gain the missing tools: list/run/stop bots and get results; start/continue/stop an Apply for me run and get its status; build a résumé and approve it; pick/write a letter; match a job (score, missing skills); list résumés and set a job's résumé; add/edit facts; list needs-you items.
- **FR-004**: Actions that apply, send, delete or change profile facts MUST require a user confirmation recorded in the app, whoever calls them.
- **FR-005**: Chat (when connected) MUST show each action as a visible card with its result.
- **FR-006**: The app MUST work fully without any AI connected.

## Success Criteria

- **SC-001**: The 10 most common tasks can be done from the Ask bar in ≤ 2 interactions.
- **SC-002**: With Claude connected, "apply to <job> for me" reaches the final check with no other instruction.
- **SC-003**: 0 applications sent or facts changed without a recorded user confirmation (audit log).
