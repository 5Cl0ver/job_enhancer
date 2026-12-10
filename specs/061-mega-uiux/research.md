# Research: The whole app, redesigned (061)

Builds on [051 research](../051-calm-redesign/research.md) (inventory of today's styles, patterns). New decisions:

## R1. The look
- **Decision**:
  - warm paper background (#F4F1EA);
  - black ink (#16161A) for text and the one main button;
  - lime (#D9F26A) only for "new" and highlights;
  - meaning colours: green #15803D done, amber #B45309 needs you, red problem, violet for Smart boost;
  - Instrument Serif for page titles, Geist for everything else.
- **Rationale**: the app today is the default dark shadcn look, which reads as a template. A paper-and-ink look with one signature colour is calm, premium and easy to recognise. Serif titles give it a voice without hurting readability. The owner asked for "amazing" and "less brain power": high contrast, few colours, one action.
- **Alternatives**: keep dark indigo (rejected: it's what feels ugly); 051's warm/cool mockup (folded in); a bright gradient brand (rejected: busy, and dates fast).

## R2. What opens first
- **Decision**: Today opens on **Needs you**, not on a checklist or a job list.
- **Rationale**: Today shows the actions waiting on the owner (interview emails, unfinished applications, missing files). The checklist is for new users only and shrinks to a row.
- **Alternatives**: a dashboard of charts (rejected: numbers don't tell you what to do).

## R3. Files on a job's page
- **Decision**: the résumé and letter are two tiles under "Sending with this job", each with its own buttons.
- **Rationale**: the tester's clearest win was "each saved job shows its own résumé and letter". Making those the centre of the page reinforces the app's core idea.

## R4. One name per thing
- **Decision**: one list in `lib/names.ts`, plus a test that fails if an old name shows in what the user sees.
- **Rationale**: the tester found two names for the résumé and three for the AI switch. Without a list, the names drift again.

## R5. Job Catcher install and update
- **Decision**: one download, then three numbered pictures (unzip over the folder, open Extensions, press Reload). The panel always shows its version against the newest.
- **Rationale**: the Web Store was ruled out (owner, 2026-12-08), so the steps can't be removed, only made friendly.

## R6. A cover letter on day one
- **Decision**: upload in Me. "Write a draft" works from the job and the Main résumé alone; with no AI available, it gives a plain template to fill in.
- **Rationale**: today a new user hits "add a story first" and stops.
