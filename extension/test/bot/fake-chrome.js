// A small in-memory Chrome for the bot runner's unit tests (050): tabs, tab
// groups, windows, storage and page reading, with every call recorded. Pages
// "load" at once; what a page reads as is up to the test (`pages`).

/**
 * @param {{read?: (url: string, what: string) => object}} [opts]
 *   `read`: what the page at `url` gives the bot's reader ("results",
 *   "posting", "expand", "label").
 */
export function fakeChrome({ read = () => ({ rows: [] }) } = {}) {
  const calls = [];
  const stores = { local: {}, session: {} };
  const listeners = { updated: new Set(), removed: new Set() };
  const tabs = new Map();
  const groups = new Map();
  let nextTab = 100;
  let nextGroup = 1;
  const WINDOW = 1;
  const note = (name, ...args) => calls.push([name, ...args]);
  const copy = (t) => ({ ...t });
  const area = (name) => ({
    async get(key) {
      if (key == null) return { ...stores[name] };
      const keys = Array.isArray(key) ? key : [key];
      return Object.fromEntries(keys.filter((k) => k in stores[name]).map((k) => [k, structuredClone(stores[name][k])]));
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) stores[name][k] = structuredClone(v);
    },
    async remove(key) {
      for (const k of Array.isArray(key) ? key : [key]) delete stores[name][k];
    },
  });
  const loaded = (id) =>
    setTimeout(() => {
      for (const fn of listeners.updated) fn(id, { status: "complete" }, copy(tabs.get(id) || {}));
    }, 0);
  const need = (id) => {
    const t = tabs.get(id);
    if (!t) throw new Error(`No tab with id: ${id}`);
    return t;
  };

  const chrome = {
    storage: { local: area("local"), session: area("session") },
    runtime: { getPlatformInfo: async () => ({}) },
    alarms: { get: async () => null, create: () => {} },
    windows: {
      getLastFocused: async () => ({ id: WINDOW }),
      update: async (id, props) => note("windows.update", id, props),
    },
    tabGroups: {
      query: async ({ title } = {}) => [...groups.values()].filter((g) => title == null || g.title === title).map((g) => ({ ...g })),
      update: async (id, props) => Object.assign(groups.get(id), props),
    },
    tabs: {
      onUpdated: { addListener: (fn) => listeners.updated.add(fn), removeListener: (fn) => listeners.updated.delete(fn) },
      onRemoved: { addListener: (fn) => listeners.removed.add(fn), removeListener: (fn) => listeners.removed.delete(fn) },
      async get(id) {
        return copy(need(id));
      },
      async query() {
        return [...tabs.values()].map(copy);
      },
      async create({ url, active = true, windowId = WINDOW }) {
        const id = nextTab++;
        if (active) for (const t of tabs.values()) t.active = false;
        tabs.set(id, { id, url, active, windowId, groupId: -1 });
        note("tabs.create", { url, active });
        loaded(id);
        return copy(tabs.get(id));
      },
      async update(id, props) {
        const t = need(id);
        if (props.active) for (const o of tabs.values()) o.active = o.id === id;
        if (props.url) {
          t.url = props.url;
          loaded(id);
        }
        note("tabs.update", id, props);
        return copy(t);
      },
      async remove(ids) {
        for (const id of [].concat(ids)) {
          if (!tabs.delete(id)) continue;
          note("tabs.remove", id);
          for (const fn of listeners.removed) fn(id);
        }
      },
      async group({ tabIds, groupId }) {
        const gid = groupId ?? nextGroup++;
        if (!groups.has(gid)) groups.set(gid, { id: gid, windowId: WINDOW, title: "" });
        for (const id of [].concat(tabIds)) need(id).groupId = gid;
        return gid;
      },
      async ungroup(ids) {
        if (chrome.__failUngroup > 0) {
          chrome.__failUngroup -= 1;
          throw new Error("Tabs cannot be edited right now");
        }
        for (const id of [].concat(ids)) need(id).groupId = -1;
        note("tabs.ungroup", ids);
      },
    },
    scripting: {
      async executeScript({ target, files, func, args }) {
        if (files) return [];
        const [, what] = args || [];
        const t = need(target.tabId);
        if (what === "label") return [{ result: true }];
        return [{ result: read(t.url, what) }];
      },
    },
    __failUngroup: 0,
  };
  return {
    chrome,
    calls,
    tabs,
    groups,
    state: () => stores.local.je_bot_state || {},
    setState: (s) => (stores.local.je_bot_state = structuredClone(s)),
    /** A tab of the user's own (not the bot's). */
    userTab(url = "https://www.example.com/", active = true) {
      const id = nextTab++;
      if (active) for (const t of tabs.values()) t.active = false;
      tabs.set(id, { id, url, active, windowId: WINDOW, groupId: -1 });
      return id;
    },
  };
}

const REPLY = Symbol("reply");
/** A route's answer with its own status. */
export const reply = (status, body = {}) => ({ [REPLY]: true, status, body });

/**
 * A fake app: `routes` maps "GET /v1/bots/work" style keys (or a function) to
 * bodies; every call is recorded.
 */
export function fakeApp(routes) {
  const seen = [];
  const api = async (path, init = {}) => {
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : undefined;
    seen.push({ method, path, body });
    const key = `${method} ${path}`;
    const hit = routes[key] ?? Object.entries(routes).find(([k]) => k.endsWith("*") && key.startsWith(k.slice(0, -1)))?.[1];
    const out = typeof hit === "function" ? await hit(body, path) : hit;
    // A body as is, or reply(status, body); no route: 404.
    const status = out?.[REPLY] ? out.status : out === undefined ? 404 : 200;
    const json = (out?.[REPLY] ? out.body : out) ?? {};
    return { ok: status >= 200 && status < 300, status, json: async () => json };
  };
  return { api, seen };
}
