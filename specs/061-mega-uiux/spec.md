# Feature Specification: The whole app, redesigned (061)

**Created**: 2026-12-09
**Status**: Draft. Plan only. Nothing is built until the owner picks a direction on the mockup and says go.
**Supersedes**: [051 Calm and clear](../051-calm-redesign/spec.md). 051's Inbox, Me, Folders and email-connect stories are kept as written there and folded in here.
**Mockup**: https://claude.ai/artifact/G92hmSvQGJNubMd9Niy4Q8 (7 screens)
**Input**:
- Owner, 2026-12-09: "I NEED A MEGA UI/UX … I need this UI/UX amazing." Mockups first.
- The new-user UX test by Tester Bot (2026-12-09).
- The owner's 2026-12-01 notes: "looks ugly", "so I don't have to use too much brain power".

## What is wrong today

The 051 findings still hold:
- tiny grey text everywhere;
- boxes inside boxes;
- ~400 one-off colours;
- every page laid out differently;
- a busy Inbox and a long Me.

The new-user test adds:
1. **Nobody explains how it fits together.** Main résumé → each job gets its own files → Job Catcher learns your answers → Smart boost.
2. **Two names for one thing.** "Main résumé" vs "master résumé"; "My AI" vs "Smart boost" vs "AI booster".
3. **Two pages are endless scrolls.** Résumés, and Profile & answers.
4. **A new user can't get a cover letter.** There's no upload in Me, and Build needs stories first.
5. **Search results can't be saved directly.** There's no Save on a result, and board vs live search isn't explained.
6. **Installing and updating Job Catcher reads like developer instructions.**
7. **Sign-up feels unfinished.** It has no name field, and the confirmation email comes from "Supabase Auth".
8. **The app opens on a checklist, not on what needs you today.**

## User Scenarios & Testing

### US1: One look everywhere (P1)
Every page shares the same pieces: warm paper background, black ink, one highlight colour for "new", serif page titles, one box style, and colour only where it means something (green done, amber needs you, red problem). One black button per screen marks the thing to do next.
**Test**: a screenshot sweep of every page, on phone and computer, light and dark, finds no leftover old styles.

### US2: Today opens on what needs you (P1)
Today shows, in this order:
- a greeting with one line of what's new;
- **Needs you**: each item is one sentence with one button (move to Interview, finish an application, pick a résumé);
- the counts by stage;
- new jobs from your bots, each with Save;
- the jobs that moved recently.

The Getting-started checklist shrinks to one row until it's done.
**Test**: with 3 things needing you, each is cleared from Today in one tap.

### US3: A job's page shows what you're sending (P1)
At the top: the stage bar and one main button, "Open application".
Then **Sending with this job**: the résumé tile (fit %, View / Change / Tailor again) and the letter tile (Write a draft / Upload one).
Then the skills check as tap chips, the Job Catcher status ("31 of 33 filled · answer 2"), and what happened, in order.
**Test**: from a saved job, a new user can see, change and add both files without leaving the page.

### US4: Find saves in one tap (P1)
- One search bar (what + where).
- Filters as chips.
- Every result has **Save**, which shows "Saved · Undo".
- One plain line explains asking the job sites live: free, 5 a day, given back if nothing is found.
- "Make this a bot" turns the search into a daily bot.

**Test**: save 3 results without opening any of them.

### US5: Welcome explains the whole idea in one screen (P1)
Welcome has 3 short steps. Step 1 shows the four pieces (Main résumé, each job's files, Job Catcher, Smart boost) and asks for the résumé. Step 2 covers what you want (titles, place, pay). Step 3 gets Job Catcher, in plain words with one download.
Sign-up asks for your name and lands on a "check your inbox" screen. The confirmation email says Job Enhancer.
**Test**: a brand-new tester can say back how the four pieces fit after Welcome.

### US6: Me like phone settings (P1)
Me is grouped like phone Settings:
- About me: Profile, What I want, My answers;
- My files: Résumés, Cover letters;
- Connected: Job Catcher, Smart boost, Email;
- Account.

Each row shows its current value. Profile & answers and Résumés become short pages. Saving works one way: switches save instantly; typed fields have one Save bar.
This is 051 US3, plus Résumés split into Main résumé, Other résumés and Skills.

### US7: One name per thing (P1)
| One name | Replaces |
|---|---|
| Main résumé | master résumé |
| Smart boost | My AI (as the setting), AI booster |
| Folder | collection, "save into" |
| Job | card, tracker |
| Inbox | Email updates |
| Job Catcher | the extension |

The help text, the empty states, the extension and the MCP tool descriptions all use the same words.

### US8: Inbox, Folders, email connect (P2)
These are kept from 051: US2 (Inbox), US4 (Folders) and US5 (email connect). They move to the new look.

### US9: A cover letter from the first day (P2)
Me › Cover letters lets you upload one. "Write a draft" works with no stories: it drafts from the job and your Main résumé, and suggests adding a story later. It needs Smart boost or a connected AI; without either, you get a plain template to fill in.

### US10: Job Catcher's panel in the same look (P2)
The side panel uses the same look.
- **Top:** "31 of 33 filled" with a progress bar.
- **Middle:** the quick-card deck.
- **Below that:** three lines: Filled and checked, Smart boost answered (look over), New to Job Catcher.
- **Bottom:** a "What Smart boost saw" link. The AI layer itself (what the AI may see, when it may guess) gets its own spec; this one only draws its place in the panel.

Installing and updating Job Catcher becomes three numbered pictures with one download button.

### Edge cases
- **Dark mode:** gets its own pass after the light direction is picked; it is not assumed.
- **Long names:** truncated, never pushing buttons off the screen.
- **No AI:** everything works; AI-only buttons explain what they'd need.
- **Old links:** keep landing on the right page.
- **Phone:** same features as computer; taps ≥44px.

## Requirements
- **FR-001–FR-021** of 051 stay in force. Its tokens and type scale are re-valued to the mockup's look: paper #F4F1EA, ink #16161A, lime #D9F26A, Geist + Instrument Serif.
- **FR-101**: Today MUST open on Needs you (items from Inbox, unfinished applications and jobs without files), then stage counts, new jobs, and recently moved jobs.
- **FR-102**: A job's page MUST show the résumé and cover letter for that job as two tiles, each with its actions, above the posting.
- **FR-103**: Every search and bot result MUST have Save, with Undo.
- **FR-104**: Welcome MUST explain the four pieces on its first step and be at most 3 steps. Sign-up MUST ask for a name.
- **FR-105**: Each thing MUST have one name, from the table in US7, across the app, the extension and the MCP tool descriptions.
- **FR-106**: Résumés and Profile & answers MUST become short pages of at most 3 sections each.
- **FR-107**: A new user MUST be able to upload a cover letter in Me and get a draft without stories.
- **FR-108**: The Job Catcher panel MUST use the shared look; installing and updating MUST be one download plus three pictured steps.
- **FR-109**: The owner MUST approve the mockup's direction (look, Today, the job page) before any page is rebuilt.

## Success Criteria
- **SC-101**: A new tester explains how the pieces fit after Welcome, and saves, tailors and fills one job without asking for help.
- **SC-102**: Every item in Needs you on Today is cleared in one tap.
- **SC-103**: There are 0 places where one thing has two names.
- **SC-104**: The 051 targets hold:
  - under 15% smallest-size text;
  - 0 one-off colours;
  - 1 title style and 2 widths;
  - any setting within 2 taps.
- **SC-105**: The owner says it looks amazing. This is the real bar.

## Assumptions
- No new backend data, except: an uploaded cover letter (cover letters already exist; this adds an upload path) and the sign-up name (already on the user).
- Same stack, no new libraries beyond the two Google Fonts.
- The mockup is the direction, not pixel-final; the build follows the shared kit, not hand-styled pages.
