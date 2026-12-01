# Implementation Plan: Résumé builder (047)

**Spec**: [spec.md](spec.md) · **Roadmap**: [../ROADMAP-assistant.md](../ROADMAP-assistant.md)

## Approach

- **Pieces**: new `resume_blocks` (user_id, kind: opener|role|bullet|skills_row|education|cert|project, role_ref, text, tags[], locked, order, source_resume_id). Built from the master's markdown (the spec-025 grammar `resume_pdf.py` already renders: `#` name, `>` title, `## SECTION`, job headers with dates, `-` bullets, `**Label:**` skills rows) and `parsed_history`. Re-import matches by text hash, never duplicates.
- **Tags**: `match.extract_keywords` / `skills_in_resume` per bullet; user edits kept.
- **Builder** (`services/resume_builder.py`, pure): posting → `match_resume` matched/missing → rank bullets (matched-skill weight, recency, role cap, page budget) → assemble markdown in the spec-025 grammar → `check_layout` → `render_pdf`. Locked facts copied verbatim. A **no-invention check** asserts every output line is a block's text (or a locked header).
- **Approve**: `apply_resume.save_for_job` (existing) with `model_used="builder"`.
- **Skill inventory**: `skill_inventory` (user_id, skill, level have|some|no, updated_at); cards from `missing`.
- **Letters**: `letter_blocks` (hooks, stories with tags, closes); template assembly; `check_letter`; `cover_letters.set_for_job`.
- **UI**: Résumé pieces editor (Settings → Résumé), builder sheet on the job (toggles, reorder, live PDF preview, match meter, Approve), skill cards, letter builder. Phone-first.

## Technical Context

Python 3.11/FastAPI, fpdf2 (existing), React/TS. No new deps. Migration: resume_blocks, skill_inventory, letter_blocks. Tests: parser round-trip on several résumé shapes (invented data), ranking unit tests, no-invention property test, render snapshot, API tests, frontend vitest.

## Delivery

| PR | Content |
|---|---|
| A | Pieces: model, import from master, tags, editor |
| B | Builder: ranking, assembly, no-invention check, preview, approve, match meter |
| C | Skill inventory cards + letter blocks and builder |

PASS on constitution (no AI required, truthfulness enforced by test).
