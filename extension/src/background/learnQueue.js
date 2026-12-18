// The learn queue (spec 087 PR 4, T403): what the page read back
// (autofill/readBack.js) and the review list's taps, on their way to the
// app. A content script hands each learning over the moment the user moves
// on (`pushLearnings`, a send that never throws); from then on it waits
// HERE, in chrome.storage.session, until the app took it. So an update that
// orphans the content script (its chrome.runtime gone) loses nothing it
// already handed over, and a service worker restart flushes what waits.
//
// Kinds and where each goes (never anything else):
//   typed   → POST /v1/answers/answer-once/typed          (a soft link)
//   edited  → POST /v1/answers/answer-once/edited         (card-only)
//   verdict → POST /v1/answers/answer-once/verdict        (Right / Not the same)
//   update  → POST /v1/answers/answer-once/update-answer  (the user's tap)
// One entry per identical learning; a learning the app refused MAX_TRIES
// times is dropped. At most MAX_ITEMS wait.
//
// PURE (storage and the post handed in): unit-tested in
// test/learning-087.spec.js.

export const LEARN_KEY = "je_learn_queue";
export const MAX_TRIES = 5;
export const MAX_ITEMS = 100;

const ROUTES = {
  typed: "/v1/answers/answer-once/typed",
  edited: "/v1/answers/answer-once/edited",
  verdict: "/v1/answers/answer-once/verdict",
  update: "/v1/answers/answer-once/update-answer",
};
const FIELD_KEY = /^[a-z][a-z0-9_]{0,39}(\.[a-z0-9_]{1,39}){1,2}$/;
const str = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** The app's route for a learning, or null. */
export const routeOf = (item) => ROUTES[item?.type] || null;

/** The body the app takes, checked and capped; null when it isn't one. */
function bodyOf(item, about) {
  const site = str(about?.site, 255).split("/")[0] || undefined;
  const question = str(item.question, item.type === "typed" ? 300 : 500);
  if (!question) return null;
  if (item.type === "edited") return { question };
  if (item.type === "typed") {
    const value = str(item.value, 2000);
    if (!value) return null;
    return {
      question,
      kind: str(item.kind || "text", 20),
      options: (Array.isArray(item.options) ? item.options : []).map((o) => str(o, 120)).filter(Boolean).slice(0, 40),
      value,
      ...(about?.saved_job_id ? { saved_job_id: String(about.saved_job_id) } : {}),
    };
  }
  if (!FIELD_KEY.test(String(item.field_key || ""))) return null;
  if (item.type === "update") {
    const value = str(item.value, 2000);
    return value ? { field_key: item.field_key, question, value, ...(site ? { site } : {}) } : null;
  }
  if (!["same", "different"].includes(item.verdict)) return null;
  const past = str(item.past_wording, 500);
  return {
    question,
    field_key: item.field_key,
    verdict: item.verdict,
    by: "you",
    ...(site ? { site } : {}),
    ...(past ? { past_wording: past } : {}),
  };
}

/**
 * @param {{storage: {get: Function, set: Function}, post: (path: string, body: object) => Promise<object|null>, now?: () => number}} deps
 *   post: resolves the app's reply, or null when it didn't take it.
 */
export function createLearnQueue({ storage, post, now = () => Date.now() }) {
  const read = async () => {
    const got = await storage.get(LEARN_KEY).catch(() => ({}));
    return Array.isArray(got?.[LEARN_KEY]) ? got[LEARN_KEY] : [];
  };
  const write = (list) => storage.set({ [LEARN_KEY]: list.slice(-MAX_ITEMS) });

  async function push(items, about = {}) {
    const list = await read();
    const seen = new Set(list.map((x) => x.id));
    for (const item of Array.isArray(items) ? items : []) {
      const path = routeOf(item);
      const body = path ? bodyOf(item, about) : null;
      if (!body) continue;
      const id = `${path}|${JSON.stringify(body)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      list.push({ id, path, body, at: now(), tries: 0 });
    }
    await write(list);
    return list.length;
  }

  async function flush() {
    const list = await read();
    const left = [];
    for (const x of list) {
      let ok = false;
      try {
        ok = !!(await post(x.path, x.body));
      } catch {
        ok = false;
      }
      if (ok) continue;
      const tries = (x.tries || 0) + 1;
      if (tries < MAX_TRIES) left.push({ ...x, tries });
    }
    // Pushed while posting: kept too.
    const after = await read();
    const was = new Set(list.map((x) => x.id));
    await write([...left, ...after.filter((x) => !was.has(x.id))]);
  }

  // One at a time: a push during a flush never writes over it.
  let chain = Promise.resolve();
  const inTurn =
    (fn) =>
    (...args) => {
      const run = chain.then(() => fn(...args));
      chain = run.catch(() => {});
      return run;
    };
  return { push: inTurn(push), flush: inTurn(flush) };
}

/**
 * The content script's side: hand learnings to the background. Never
 * throws (an orphaned copy's send does); false when nothing was handed over.
 */
export async function pushLearnings(send, items, about = {}) {
  if (!Array.isArray(items) || !items.length) return false;
  try {
    const r = await send({ type: "learnPush", items, ...about });
    return !!r?.ok;
  } catch {
    return false;
  }
}
