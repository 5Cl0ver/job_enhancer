// The saved job the tab beside the panel is about (context.ts bestJobMatch).
// Small per-page memories in chrome.storage.local, so every view and every
// panel agrees: the jobs the user said aren't this page ("Not this job",
// undoable), the job the user saved from this page (always linked), and the
// job the user said this page is ("Is this <job>?", spec 053). What the page
// itself says about its job (src/pageFacts.js) is in chrome.storage.session.
import * as React from "react";
import { pageId as pageIdOf, postingKey } from "../../../src/autofill/hosts.js";
import { pageOf } from "../../../src/tabJob.js";
import { bestJobMatch, carriedJob, confirmedJob, jobChoices, memoAfter, memoLasts, type PageFacts, type SavedJob, type TabJobMemory } from "@/lib/context";
import { send } from "@/lib/chrome";
import { usePanel } from "@/lib/store";

const NOT_THIS = "je_not_this";
const PINNED = "je_page_job";
const CONFIRMED = "je_page_confirm";
const KEEP = 200; // pages remembered; the oldest go first

type NotThis = Record<string, string[]>;
type Pinned = Record<string, string>;
type Held = { url: string; facts: PageFacts } | undefined;

/** One page however it's reached: its posting, else its address without the #part. */
export const pageId = (url: string): string => pageIdOf(url);

/** `map` with `page` set to `value` (or removed when undefined), newest last, capped. */
function put<T>(map: Record<string, T>, page: string, value: T | undefined): Record<string, T> {
  const { [page]: _old, ...rest } = map;
  const kept = Object.entries(rest).slice(-(KEEP - 1));
  return value === undefined ? Object.fromEntries(kept) : { ...Object.fromEntries(kept), [page]: value };
}

async function read<T>(key: string): Promise<T> {
  const got = await chrome.storage.local.get(key).catch(() => ({}) as Record<string, unknown>);
  return ((got as Record<string, unknown>)[key] as T) || ({} as T);
}

/** What the tab's page says about its job, while it's on the address it was read on. */
function usePageFacts(tabId: number | null, url: string): PageFacts | null {
  const [held, setHeld] = React.useState<Held>(undefined);
  React.useEffect(() => {
    if (tabId == null) return;
    const key = `je_facts:${tabId}`;
    let live = true;
    chrome.storage.session
      .get(key)
      .then((v) => live && setHeld(v[key] as Held))
      .catch(() => {});
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "session" && changes[key]) setHeld(changes[key].newValue as Held);
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }, [tabId]);
  return held && pageOf(held.url) === pageOf(url) ? held.facts : null;
}

/** The job the user said this tab's page is, for this visit only (a page naming no one posting). */
function useVisitAnswer(tabId: number | null): { page: string; jobId: string } | undefined {
  const [visit, setVisit] = React.useState<{ page: string; jobId: string } | undefined>(undefined);
  React.useEffect(() => {
    if (tabId == null) return;
    const key = `je_confirm_tab:${tabId}`;
    let live = true;
    chrome.storage.session
      .get(key)
      .then((v) => live && setVisit(v[key] as { page: string; jobId: string } | undefined))
      .catch(() => {});
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "session" && changes[key]) setVisit(changes[key].newValue as { page: string; jobId: string } | undefined);
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }, [tabId]);
  return visit;
}

/** The job this tab's page was last surely about (spec 054), kept for this browser session. */
export const tabJobKey = (tabId: number) => `je_tab_job:${tabId}`;

function useTabJob(tabId: number | null): TabJobMemory | undefined {
  const [memo, setMemo] = React.useState<TabJobMemory | undefined>(undefined);
  React.useEffect(() => {
    if (tabId == null) return;
    const key = tabJobKey(tabId);
    let live = true;
    chrome.storage.session
      .get(key)
      .then((v) => live && setMemo(v[key] as TabJobMemory | undefined))
      .catch(() => {});
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "session" && changes[key]) setMemo(changes[key].newValue as TabJobMemory | undefined);
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }, [tabId]);
  return memo;
}

export interface PageJob {
  match: SavedJob | null;
  /** Saved jobs the user unlinked from this page, to link again. */
  hidden: SavedJob[];
  /** No saved job is surely this page: the likely ones, to ask "Is this <job>?" (spec 053). */
  choices: SavedJob[];
  notThisJob: (id: string) => Promise<void>;
  linkAgain: (id: string) => Promise<void>;
  /** The user saved this page as `id`: link it here from now on. */
  savedHere: (id: string) => Promise<void>;
  /** The user said this page is `id` (spec 053): linked, and the job learns its application. */
  confirmJob: (id: string) => Promise<{ ok: boolean }>;
}

export function usePageJob(): PageJob {
  const { tab, saved } = usePanel();
  const [notThis, setNotThis] = React.useState<NotThis>({});
  const [pinned, setPinned] = React.useState<Pinned>({});
  const [confirmed, setConfirmed] = React.useState<Pinned>({});
  React.useEffect(() => {
    let live = true;
    read<NotThis>(NOT_THIS).then((v) => live && setNotThis(v));
    read<Pinned>(PINNED).then((v) => live && setPinned(v));
    read<Pinned>(CONFIRMED).then((v) => live && setConfirmed(v));
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== "local") return;
      if (changes[NOT_THIS]) setNotThis((changes[NOT_THIS].newValue as NotThis) || {});
      if (changes[PINNED]) setPinned((changes[PINNED].newValue as Pinned) || {});
      if (changes[CONFIRMED]) setConfirmed((changes[CONFIRMED].newValue as Pinned) || {});
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }, []);
  const facts = usePageFacts(tab.id, tab.url);
  const visit = useVisitAnswer(tab.id);

  const here = pageId(tab.url);
  const page = pageOf(tab.url);
  const unlinked = notThis[here] || [];
  // Kept by the page when its address names one posting, else for this visit (the background's confirmPageJob).
  const told = confirmedJob(confirmed, tab.url) || (visit?.page === page ? visit.jobId : undefined);
  const memo = useTabJob(tab.id);
  // After a sign-in on the same site (ADP's postLogin, Workday's redirect),
  // the job this tab knew a moment ago (spec 054).
  const direct = bestJobMatch(tab, saved.jobs, unlinked, pinned[here], { facts, confirmed: told });
  const match = direct || carriedJob(memo, tab.url, saved.jobs, unlinked);
  // Only a direct match is remembered: a carried one never extends the carry.
  React.useEffect(() => {
    if (tab.id == null) return;
    const next = memoAfter(memo, tab.url, direct);
    if (next) chrome.storage.session.set({ [tabJobKey(tab.id)]: next }).catch(() => {});
    // A page the carry refuses ends the memory (never carried past another company's posting).
    else if (memo && !memoLasts(memo, tab.url, direct)) chrome.storage.session.remove(tabJobKey(tab.id)).catch(() => {});
  }, [tab.id, tab.url, direct?.id, memo?.jobId, memo?.url]);
  const hidden = saved.jobs.filter((j) => unlinked.includes(j.id) && j.id !== match?.id);
  const choices = match ? [] : jobChoices(tab, saved.jobs, unlinked, facts);

  const setHidden = React.useCallback(
    async (change: (ids: string[]) => string[]) => {
      const current = await read<NotThis>(NOT_THIS);
      const ids = change(current[here] || []);
      const next = put(current, here, ids.length ? ids : undefined);
      setNotThis(next);
      await chrome.storage.local.set({ [NOT_THIS]: next }).catch(() => {});
    },
    [here],
  );
  const setPin = React.useCallback(
    async (id: string | undefined) => {
      const next = put(await read<Pinned>(PINNED), here, id);
      setPinned(next);
      await chrome.storage.local.set({ [PINNED]: next }).catch(() => {});
    },
    [here],
  );
  const unconfirm = React.useCallback(async () => {
    const current = await read<Pinned>(CONFIRMED);
    if (!current[page]) return;
    const next = put<string>(current, page, undefined);
    setConfirmed(next);
    await chrome.storage.local.set({ [CONFIRMED]: next }).catch(() => {});
  }, [page]);

  const tabId = tab.id;
  const notThisJob = React.useCallback(
    async (id: string) => {
      await setHidden((ids) => [...new Set([...ids, id])]);
      if (pinned[here] === id) await setPin(undefined);
      if (told === id) await unconfirm();
      // The answer for this page, and a link the job learned from it, go (spec 053).
      if (tabId != null) await send({ type: "forgetPageJob", tabId, jobId: id });
    },
    [setHidden, setPin, unconfirm, pinned, here, told, tabId],
  );
  const linkAgain = React.useCallback(async (id: string) => setHidden((ids) => ids.filter((x) => x !== id)), [setHidden]);
  const sure = !!postingKey(tab.url)?.sure;
  const savedHere = React.useCallback(
    async (id: string) => {
      await setHidden((ids) => ids.filter((x) => x !== id));
      // A pin only means something where the address is one posting.
      if (sure) await setPin(id);
    },
    [setHidden, setPin, sure],
  );
  const confirmJob = React.useCallback(
    async (id: string) => {
      if (tabId == null) return { ok: false };
      const r = (await send({ type: "confirmPageJob", tabId, jobId: id })) as { ok?: boolean } | null;
      // The stored answer (and the job's new link) arrives through storage.
      return { ok: !!r?.ok };
    },
    [tabId],
  );
  return { match, hidden, choices, notThisJob, linkAgain, savedHere, confirmJob };
}
