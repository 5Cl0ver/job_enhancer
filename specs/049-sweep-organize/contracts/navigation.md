# Contract: Navigation, names and page layout

## Areas
| Area | Holds | Old routes → redirect |
|---|---|---|
| **Today** (top of My Jobs; phone tab 1) | new finds, needs you, waiting OKs, follow-ups, getting started | Bots Today card, check-in card |
| **Find** `/find` | Bots (incl. "Claude searches for me"), saved searches as bots, board search, one Results, one History | `/search`, `/search?tab=scout…`, `/bots…`, `/matches` |
| **My Jobs** `/jobs` | List · Board · Folders; each job: Apply, Status (stage, emails, follow-up), Files, Description | `/saved` |
| **Apply** (from a job) | one Apply button → chooser: Open the posting myself · Apply for me · Apply with my AI (only when connected); runs at `/apply/:id` | `/ai-apply` → job's Apply |
| **Me** `/me` | Profile & answers · Résumés, résumé types & skills · Cover letters & stories · My AI · Email connection · Account (appearance, follow-up days, export, report, delete) | `/autofill`, `/settings`, Scout → Types/Rules |
| Inbox `/email-updates` | email updates (badge) | — |

## Navigation
- Desktop sidebar: Today/My Jobs · Find · Inbox · Me (+ Ask bar on top, Waiting for your OK beside it; Admin for owner).
- Phone bar (5): **Today · Find · Ask · Inbox · Me**.
- Job Catcher panel tabs: **This page · My Jobs · Write · Me**; "Open app" → `/jobs`.

## Glossary
Folder (not collection) · Résumé type (not track) · Bot (Scout = "Claude searches for me" bot) · Apply for me / Apply with my AI · Rules (not Instructions) · Résumé (always with accents). Page titles equal nav labels.

## Page layout rule
Title (= nav label) + one-line purpose → one primary action (right on desktop, pinned bar on phone) → at most 3 sections; anything more under "More". Empty states say the next step.
