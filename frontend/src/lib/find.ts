/**
 * Find (spec 049, US5): one place to hunt for jobs — bots (Claude searching
 * for you is one of them, saved searches show as bots too), the job boards,
 * one Results list and one History. These pure helpers hold its addresses and
 * where every old address now goes, so old links, bookmarks and emails keep
 * landing on the right view.
 */
import type { SavedSearch } from "@/types/api";

/** Find's views, each at its own address. */
export const FIND = {
  bots: "/find",
  results: "/find/results",
  history: "/find/history",
  boards: "/find/boards",
  claude: "/find/claude",
} as const;

export type FindView = keyof typeof FIND;

/** Where résumé types are edited now (Me → Résumés → Pieces, types & skills). */
export const RESUMES_PATH = "/me/resumes/skills#types";

/** The board search's own words in the address (Find → Job boards). */
const BOARD_KEYS = [
  "q",
  "location",
  "remote_only",
  "salary_min",
  "salary_max",
  "experience",
  "job_type",
  "page",
];
/** Results' filters in the address. */
const RESULT_KEYS = ["run", "status", "sort", "type", "from"];

function withQuery(path: string, from: URLSearchParams, keys: string[]): string {
  const q = new URLSearchParams();
  for (const k of keys) {
    const v = from.get(k);
    if (v != null && v !== "") q.set(k, v);
  }
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/**
 * The new address for an old one (FR-008): `/search` (board search or the
 * Claude Scout tab and its views), `/bots`, `/matches`. Anything else is
 * returned unchanged. `search` is the old query string ("?tab=scout…").
 */
export function newFindPath(pathname: string, search = ""): string {
  const p = new URLSearchParams(search);
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/matches") return `${FIND.results}?from=saved`;
  if (path === "/bots") return FIND.bots;
  if (path !== "/search") return `${pathname}${search}`;

  if (p.get("tab") === "scout") {
    switch (p.get("view")) {
      case "results":
        return withQuery(FIND.results, p, RESULT_KEYS);
      case "history":
        return withQuery(FIND.history, p, ["run"]);
      case "types":
        return RESUMES_PATH;
      case "instructions":
        return `${FIND.claude}?view=rules`;
      default:
        return FIND.claude;
    }
  }
  // A board search (it has words to search) opens on Job boards; the bare
  // old "Find Jobs" page opens on Find itself.
  if (BOARD_KEYS.some((k) => p.has(k))) return withQuery(FIND.boards, p, BOARD_KEYS);
  return FIND.bots;
}

/** A board search's address, e.g. from the Ask bar's "find help desk jobs". */
export function boardsLink(q: string, location?: string | null): string {
  const p = new URLSearchParams({ q });
  if (location) p.set("location", location);
  return `${FIND.boards}?${p.toString()}`;
}

/** "Make it a bot" from a saved search: the address of a new bot, pre-filled. */
export function botFromSearchLink(s: Pick<SavedSearch, "id">): string {
  return `/bots/new?search=${encodeURIComponent(s.id)}`;
}

/** What a new bot starts with when it's made from a saved search. */
export function draftFromSearch(
  s: Pick<SavedSearch, "name" | "q" | "location" | "remote_only">,
): {
  name: string;
  titles: string[];
  place: { text: string } | null;
  remote: "any" | "only";
} {
  const title = s.q.trim();
  return {
    name: s.name.trim(),
    titles: title ? [title] : [],
    place: s.location?.trim() ? { text: s.location.trim() } : null,
    remote: s.remote_only ? "only" : "any",
  };
}

/** One saved search, said plainly like a bot: "“help desk” · Springfield · remote only". */
export function searchSentence(
  s: Pick<SavedSearch, "q" | "location" | "remote_only">,
): string {
  return [`“${s.q}”`, s.location || null, s.remote_only ? "remote only" : null]
    .filter(Boolean)
    .join(" · ");
}
