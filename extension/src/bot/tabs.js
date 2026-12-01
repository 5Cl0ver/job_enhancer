// Which tabs are the bot's (0.55.1). PURE: handed Chrome's tabs and groups,
// it says which one tab the bot keeps and which of its own to close, so there
// is never more than ONE bot tab and ONE "Job Catcher bot" group.
//
// A tab is the bot's only while it sits in a group titled "Job Catcher bot".
// A tab the user is on (active) is never taken or closed here: it is theirs.
// A tab left for the user (a site check: `theirs`) is never the bot's again,
// even if taking it out of the group failed.

/**
 * @param {{id: number, active?: boolean, groupId?: number, windowId?: number}[]} tabs  every open tab
 * @param {{id: number, title?: string, windowId?: number}[]} groups  the bot's groups (titled GROUP_TITLE)
 * @param {number | null} known  the tab the bot remembers (kept first when it's still the bot's)
 * @param {Iterable<number>} [theirs]  tabs left for the user (site checks)
 * @returns {{keep: number | null, close: number[]}}
 */
export function chooseTabs(tabs, groups, known = null, theirs = []) {
  const ours = new Set((groups || []).map((g) => g.id));
  const left = new Set(theirs);
  const mine = (tabs || []).filter((t) => t && ours.has(t.groupId) && !t.active && !left.has(t.id));
  if (!mine.length) return { keep: null, close: [] };
  const keep = mine.find((t) => t.id === known) || mine[0];
  return { keep: keep.id, close: mine.filter((t) => t.id !== keep.id).map((t) => t.id) };
}

/**
 * What to do with the bot's tabs when it is done or stopped: close every tab
 * of its own (in its group, not in front) and the tab it was working in. The
 * one the user is on is never closed: it is let go of (out of the group).
 * @param {{id: number, active?: boolean, groupId?: number}[]} tabs
 * @param {{id: number}[]} groups
 * @param {number | null} current
 * @param {Iterable<number>} [theirs]  tabs left for the user (site checks)
 * @returns {{close: number[], letGo: number[]}}
 */
export function tabsToClose(tabs, groups, current = null, theirs = []) {
  const ours = new Set((groups || []).map((g) => g.id));
  const left = new Set(theirs);
  const close = [];
  const letGo = [];
  for (const t of tabs || []) {
    if (!t || left.has(t.id)) continue;
    const mine = t.id === current || ours.has(t.groupId);
    if (!mine) continue;
    (t.active ? letGo : close).push(t.id);
  }
  return { close, letGo };
}

/**
 * The bot's group to put a new tab in: one already in that window (reused),
 * else null (a new group is made). Never a second group in one window.
 * @param {{id: number, windowId?: number}[]} groups
 * @param {number} windowId
 */
export function groupIn(groups, windowId) {
  return (groups || []).find((g) => g.windowId === windowId)?.id ?? null;
}
