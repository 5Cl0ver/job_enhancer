# Implementation Plan: Assistant (048)

**Spec**: [spec.md](spec.md) · **Roadmap**: [../ROADMAP-assistant.md](../ROADMAP-assistant.md)

## Approach

- **Action layer** (`backend/app/services/actions/`): one function per user action with typed input/output and a `needs_confirm` flag; API routes and MCP tools are thin wrappers. Built up across 046/045/047 so 048 mostly adds wrappers.
- **Confirmations**: `action_confirmations` (user_id, action, payload hash, confirmed_at, via app/panel/phone). AI tools that need a confirm return `{needs_confirm, confirm_url}` and the app shows a confirm card; the action runs only after the tap.
- **Ask bar** (frontend + panel): a small command grammar (verbs: find, apply, build, write, show, answer, run, stop, how did) + entity resolver over the user's jobs, companies, bots, résumé types and places (rapidfuzz on the server, cached lists on the client). Suggestions as chips; Enter shows a preview card; confirm runs it.
- **MCP**: add the FR-003 tools in `mcp_server.py`, mirroring actions; keep existing Scout/Apply tools.
- **Daily check-in**: built on 046's summary job + 045's open runs + follow-ups.

## Technical Context

No new deps. Migration: action_confirmations. Tests: grammar/resolver unit tests (many phrasings, invented data), action-layer tests, MCP tool tests incl. confirm gating, frontend vitest for the Ask bar.

## Delivery

| PR | Content |
|---|---|
| A | Action layer consolidation + confirmations + audit |
| B | Ask bar (app, phone, panel) |
| C | MCP tools for every action + chat action cards; daily check-in card |

PASS (AI optional; confirmations protect the user).
