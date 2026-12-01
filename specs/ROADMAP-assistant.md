# Roadmap: an assistant that knows you (046 → 045 → 047 → 048)

**Goal (owner, 2026-11-30):** Job Enhancer should feel like talking to a personal job bot — "find me jobs", "apply to this one for me" — that already knows you: your résumés, answers, preferences and history. It must work for **everyone, in any field, anywhere**, with **no AI required**. AI is an optional, nicer way to talk to it.

## One engine, two ways in

```text
            ┌──────────────── ways in ────────────────┐
            │  Buttons + Ask bar (no AI, everyone)    │
            │  Chat with a connected AI (optional)    │
            └───────────────────┬─────────────────────┘
                                │ same actions
 ┌──────────────────────────── engine (code) ─────────────────────────────┐
 │ FIND      Job Bots (046): feeds, APIs, local companies, boards in      │
 │           your browser → rules brain → scored results                 │
 │ PREPARE   Résumé builder (047): your own bullets, picked per job;      │
 │           letter from your stories; facts locked                       │
 │ APPLY     Apply for me (045): Job Catcher fills every step, Needs-you  │
 │           taps, page review, final check, you press Submit, Applied    │
 │ REMEMBER  profile, answer bank (044), résumé types, skills you have,   │
 │           what you kept/skipped/applied — the bot learns by rules      │
 └────────────────────────────────────────────────────────────────────────┘
```

**Rules that hold everywhere:** never invent facts about the user; never submit without the user's OK; never sneak past a site; keep when in doubt; every decision shows why; phone-first; plain short words.

## Order and why

| # | Spec | Feels like | Depends on |
|---|---|---|---|
| 1 | **046 Job Bots** | "find me jobs" | 044 readers + bank |
| 2 | **045 Apply for me** | "apply to this one for me" | 044 filling; uses the job's own files or 047 when ready |
| 3 | **047 Résumé builder** | "make my résumé for this job" | master résumé; match.py |
| 4 | **048 Assistant** | "just talk to it" | the actions above as tools |

Shared groundwork pulled forward where first needed: notifications (web push + email) in 046; the action layer (one service call per user action, reused by buttons, Ask bar and AI tools) grows with each spec.
