// Which tabs are the bot's (0.55.1): one bot tab and one group, never more.
import { describe, expect, it } from "vitest";
import { chooseTabs, groupIn, tabsToClose } from "../../src/bot/tabs.js";

const groups = [
  { id: 7, title: "Job Catcher bot", windowId: 1 },
  { id: 9, title: "Job Catcher bot", windowId: 2 },
];
const tab = (id, groupId = -1, more = {}) => ({ id, groupId, active: false, windowId: 1, ...more });

describe("chooseTabs", () => {
  it("keeps the tab the bot remembers and closes its other tabs (strays)", () => {
    const tabs = [tab(1), tab(2, 7), tab(3, 7), tab(4, 9)];
    expect(chooseTabs(tabs, groups, 3)).toEqual({ keep: 3, close: [2, 4] });
  });

  it("takes back a tab of its own when it remembers none (a restarted worker)", () => {
    expect(chooseTabs([tab(1), tab(5, 7)], groups, null)).toEqual({ keep: 5, close: [] });
  });

  it("never takes or closes a tab the user is on, or one outside its group", () => {
    const tabs = [tab(1), tab(2, 7, { active: true }), tab(3, 4)];
    expect(chooseTabs(tabs, groups, 2)).toEqual({ keep: null, close: [] });
  });

  it("has nothing to do with no group of its own", () => {
    expect(chooseTabs([tab(1, 7)], [], 1)).toEqual({ keep: null, close: [] });
    expect(chooseTabs(undefined, undefined)).toEqual({ keep: null, close: [] });
  });
});

describe("tabsToClose", () => {
  it("closes every tab of its own and the tab it worked in, never the user's", () => {
    const tabs = [tab(1), tab(2, 7), tab(3, 9), tab(4, 7, { active: true }), tab(5)];
    expect(tabsToClose(tabs, groups, 5)).toEqual({ close: [2, 3, 5], letGo: [4] });
  });

  it("never closes the tab it worked in when the user is on it: lets go of it instead", () => {
    expect(tabsToClose([tab(2, 7, { active: true })], groups, 2)).toEqual({ close: [], letGo: [2] });
    expect(tabsToClose([tab(2, -1, { active: true })], groups, 2)).toEqual({ close: [], letGo: [2] });
  });

  it("never touches a tab left for the user at a check, even still in the group", () => {
    const tabs = [tab(2, 7), tab(3, 7), tab(4, 7, { active: true })];
    expect(tabsToClose(tabs, groups, 3, [3, 4])).toEqual({ close: [2], letGo: [] });
  });
});

describe("chooseTabs and a check's tab", () => {
  it("never takes back a tab left for the user, even if it is still in the group", () => {
    expect(chooseTabs([tab(2, 7), tab(3, 7)], groups, 2, [2])).toEqual({ keep: 3, close: [] });
    expect(chooseTabs([tab(2, 7)], groups, null, new Set([2]))).toEqual({ keep: null, close: [] });
  });
});

describe("groupIn", () => {
  it("reuses the bot's group in that window, else none", () => {
    expect(groupIn(groups, 2)).toBe(9);
    expect(groupIn(groups, 3)).toBeNull();
    expect(groupIn([], 1)).toBeNull();
  });
});
