# Quickstart: Knows you, organized (049)

## Tests
```bash
cd backend && .venv\Scripts\python -m pytest -q tests/about_me tests/scout_rules tests/bots
cd frontend && npx vitest run && npx vite build
```
Expected: field banks (nurse, welder, teacher, IT) give sensible top results; no off-title job reaches the bar; redirects from every old route land on the new area.

## By hand
1. New account, upload an invented nurse résumé → Today says "Make your first bot" → bot setup suggests nurse titles and prefills the town → first results are nursing jobs with sensible scores.
2. Change minimum pay once in Me → the bot, résumé type and Apply for me all use it.
3. Open a saved job → one Apply button → Apply for me → files step shows a built résumé with before/after match.
4. Phone: Today · Find · Ask · Inbox · Me; make a folder, rename it, select 10 jobs, move them.
5. Me → Account: change follow-up days → Today's follow-ups update.
6. Me → My AI → turn on Smart boost (consent shown) → bot setup shows "Suggested by AI" titles next to the rule ones; bot results show a short "AI says…" note on the top few; a new question in Apply for me offers a draft; the résumé builder offers "Reword" per bullet. Turn it off → all of these disappear, everything else works the same.
7. Owner health view: the configured model shows "answering"; set a retired id → it shows EOL and the next model is used.
