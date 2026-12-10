# Implementation Plan: Calm and clear (051)

**Branch**: `051-calm-redesign` | **Date**: 2026-12-01 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `/specs/051-calm-redesign/spec.md`

## Summary

The app is organized well but looks busy and asks for too much reading.

**Approach: fix the base first, then the three screens the owner named.**
1. **Base:** one set of design tokens (meaning colours, type scale, spacing, radius, two widths) and a small kit of shared primitives: Page, Section, Row, SettingRow, SaveBar, StatusChip and ActionMenu. Button is restyled.
2. **Inbox:** regroup into Needs you / Done for you / Other, with one-sentence rows and one Check email button.
3. **Me:** an iOS-style grouped list. Profile is split into three pages, and saving works one way everywhere.
4. **Folders:** a visible current folder, a ⋯ menu, Move to folder on every job, and long-press select on phone.
5. **Email connect:** a provider picker driven by one server list. Gmail and iCloud connect by app password; Outlook and Proton are explained honestly.
6. **Mail-source seam:** so that sign-in connectors can come later.

A clickable mockup is approved by the owner before any code changes. The build is 6 PRs.

## Technical Context

**Language/Version**: TypeScript 5 / React 19.2 (frontend); Python 3.11 (backend, PR E only)

**Primary Dependencies**: Vite, react-router-dom 7, TanStack Query 5, Tailwind CSS v4 (`@theme inline`, OKLCH tokens), shadcn/ui on `@base-ui/react`, class-variance-authority, sonner (Undo toasts); FastAPI + SQLAlchemy async (PR E)

**Storage**: none new. Supabase Postgres unchanged, with **no migration**.

**Testing**: Vitest + Testing Library (unit and component), Playwright (e2e and the screenshot sweep), pytest (provider list + mail-source parity)

**Target Platform**: web app on phone (390px) and computer (1280px+), light and dark; Vercel + Render

**Project Type**: web application (frontend + backend)

**Performance Goals**: no regression. Instant-save feedback within 300ms (optimistic). No new bundle over 10 kB gzipped.

**Constraints**:
- $0 hosting.
- No AI required.
- Phone has the same features as computer.
- Taps ≥44px, inputs ≥16px on phone.
- WCAG AA contrast in both themes.
- The repo is public: invented data only.
- The extension side panel is untouched.
- API and MCP names stay (for example "collection").

**Scale/Scope**: ~45 routes and components touched. Inbox (1,015 lines), Me (9 pages, ~60 fields), Folders (5 files), EmailConnectCard, and 3 backend email call sites.

## Constitution Check

| Principle | How 051 complies |
|---|---|
| I. Portfolio quality | A consistent design system is the most visible portfolio signal. The raw-colour guard in CI keeps it consistent. |
| II. User-centric (intuitive, <2s, WCAG 2.1 AA) | This spec exists for this. AA contrast is checked for every token pair in both themes. Instant feedback, ≥44px targets. |
| III. AI degrades gracefully | No AI is involved. Everything works with AI off. |
| IV. Security/privacy | No new data is stored. The provider list is public data. App passwords keep the existing Fernet path. No mail content is added to logs. |
| V. Test-driven | Pure functions (inboxSections, settingsIndex, save hooks) are unit-tested. Provider parity is tested. E2E runs once per PR, plus a screenshot sweep. |
| VI. Clean architecture | One token source, one stage map, one provider list (server), and one mail-source seam. Duplicates are deleted (the Inbox LOOK map and the client PROVIDERS list). |
| VII. Simplicity | No new libraries and no migration. Primitives are thin wrappers over existing shadcn parts. Folder colours and OAuth are deferred. |

**Gate: PASS.** There are no violations, so Complexity Tracking is empty.

**Post-design re-check: PASS.** The design added one read-only endpoint and one internal protocol, with no new storage or dependencies.

## Project Structure

### Documentation (this feature)

```text
specs/051-calm-redesign/
├── spec.md
├── plan.md              # this file
├── research.md          # R1–R10 decisions
├── data-model.md        # tokens, inbox grouping, Me routes, provider fields, MailSource
├── quickstart.md        # validation steps, incl. the mockup gate
├── contracts/
│   ├── ui-kit.md        # primitives' props
│   └── email-providers.md
├── checklists/requirements.md
└── tasks.md             # next: /speckit-tasks (after the owner approves the mockup)
```

### Source Code (repository root)

```text
frontend/src/
├── globals.css                         # A: tokens (meaning, stages, type, widths), dark values
├── components/ui/button.tsx            # A: new style (no shadow), phone height built in
├── components/common/
│   ├── PageHeader.tsx → Page.tsx       # A: Page, Section (PageSection/MoreSection folded in)
│   ├── Row.tsx                         # A: Row, RowList (new)
│   ├── SettingRow.tsx                  # A (new) + hooks/useInstantSetting.ts
│   ├── SaveBar.tsx                     # A (new) + hooks/useSaveForm.ts
│   ├── StatusChip.tsx, ActionMenu.tsx  # A (new)
│   └── EmptyState.tsx                  # A: restyle
├── lib/stageStyle.ts                   # A: reads stage tokens; single stage map
├── routes/EmailUpdatesPage.tsx         # B: rebuilt on Section/Row; lib/inboxSections.ts (new)
├── components/email/*                  # B: rows, JobEmails restyled with the same row
├── routes/MePage.tsx                   # C: grouped list + Find a setting (lib/settingsIndex.ts)
├── routes/MeSectionPage.tsx            # C: Account → SettingRows; My AI reorder
├── routes/AutofillMemoryPage.tsx       # C: split → MeProfilePage, MeWantsPage, MeAnswersPage
├── router.tsx                          # C: /me/wants, /me/answers + anchor redirects
├── components/layout/nav.ts            # C: ME_PAGES groups
├── routes/FoldersPage.tsx, components/jobs/{Folders,CollectionSidebar,PhoneJobList,SavedJobsBody,JobActions}.tsx  # D
├── components/settings/EmailConnectCard.tsx  # E: picker from /v1/email/providers
└── (all other routes)                  # F: onto Page/Section/Row

backend/app/
├── services/email_providers.py         # E: steps, app_password_url, note, order, not_yet
├── services/mail_source.py             # E (new): MailSource protocol, ImapAppPasswordSource, mail_source_for
├── api/v1/email.py                     # E: GET /providers; scan via mail_source_for; connect 400 for not_yet
├── services/email_recheck.py, email_view.py  # E: via mail_source_for
└── tests/test_email_providers.py, test_mail_source_parity.py  # E
```

**Structure Decision**: this is the existing web-app layout. Only the files above are touched. The extension folder is untouched.

## Phases after this plan

1. **Mockup (now, no code):** a private HTML artifact with Inbox, the Me hub, Me → Profile with the SaveBar, and My Jobs inside a folder (phone and computer, light/dark, warm/cool). The owner reviews it.
2. **Owner go** on the direction, then `/speckit-tasks`.
3. **Build:** A first (tokens + primitives + app-wide colour swap), then B, C, D and E in parallel worktrees, then F with the screenshot sweep. One review and one re-check per PR; full e2e once per PR.

## Later specs (need owner decisions, not part of 051)

- 052 Gmail one-click sign-in: Google shows an "unverified app" screen, and there is a 100-user cap until a paid review.
- 053 Outlook/Hotmail via Microsoft sign-in.
- 054 A forwarding address, for Proton and work mail. This needs a domain (~$10/yr).
- Folder colour dots, and the restyle of the Job Catcher side panel.

## Complexity Tracking

None.
