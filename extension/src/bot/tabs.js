// Which tabs are the bot's (0.55.1). PURE: handed Chrome's tabs and groups,
// it says which one tab the bot keeps and which of its own to close, so there
// is never more than ONE bot tab and ONE "Job Catcher bot" group.
//
// A tab is the bot's only while it sits in a group titled "Job Catcher bot".
// A tab the user is on (active) is never taken or closed here: it is theirs.
// (A check tab left for the user, or a tab the user went to, is taken out of
// the group first, so it is never the bot's again.)

/**
 * @param {{id: number, active?: boolean, groupId?: number, windowId?: number, index?: number}[]} tabs  every open tab
 * @param {{id: number, title?: string, windowId?: number}[]} groups  the bot's groups (titled GROUP_TITLE)
 * @param {number | null} known  the tab the bot remembers (kept first when it's still the bot's)
 * @returns {{keep: number | null, close: number[]}}
 */
export function chooseTabs(tabs, groups, known = null) {
  const ours = new Set((groups || []).map((g) => g.id));
  const mine = (tabs || []).filter((t) => t && ours.has(t.groupId) && !t.active);
  if (!mine.length) return { keep: null, close: [] };
  const keep = mine.find((t) => t.id === known) || mine[0];
  return { keep: keep.id, close: mine.filter((t) => t.id !== keep.id).map((t) => t.id) };
}

/**
 * The tabs to close when the bot is done or stopped: every tab of its own
 * (in its group, not in front) and the tab it was working in.
 * @param {{id: number, active?: boolean, groupId?: number}[]} tabs
 * @param {{id: number}[]} groups
 * @param {number | null} current
 * @returns {number[]}
 */
export function tabsToClose(tabs, groups, current = null) {
  const ours = new Set((groups || []).map((g) => g.id));
  const out = (tabs || []).filter((t) => t && (t.id === current || (ours.has(t.groupId) && !t.active))).map((t) => t.id);
  return [...new Set(out)];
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
