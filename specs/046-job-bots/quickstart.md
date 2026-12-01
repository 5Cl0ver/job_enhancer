# Quickstart: Job Bots (046)

## Tests
```bash
cd backend && .venv\Scripts\python -m pytest -q tests/scout_rules tests/bots
cd extension && npx vitest run test/bot && npx playwright test e2e/bot.spec.js
```
Expected: rules and scoring banks pass; each feed/API module parses its recorded fixtures; each site reader reads its saved pages; the lab bot run reads results → postings → next page, pauses on a check page, skips a broken page and finishes from other sources.

## Check by hand
1. Bots → New bot: pick a résumé type, a place and radius, a minimum pay; leave LinkedIn off. Start.
2. Feeds and APIs results appear first; then Job Catcher opens one labeled tab and reads Indeed/ZipRecruiter at a steady pace. Stop works from the side panel.
3. The run shows found / dropped (each with its reason) / opened / kept; results in Scout with score parts and flags.
4. If a site shows a check: the bot pauses that site, the panel says what to do; after Continue it resumes.
5. With Chrome closed at a scheduled time, feeds/APIs still run; browser sources run once when Chrome opens.
