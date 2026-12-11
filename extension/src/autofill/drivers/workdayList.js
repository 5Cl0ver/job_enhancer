// Workday's one-choice list: a button[aria-haspopup=listbox] in a
// formField-… box; its options are drawn in an "active popup" as
// li > promptOption > promptLeafNode (the leaf is what listens to a click).

export const BOX = "[data-automation-id^=formField]";
export const POPUPS = '[data-automation-activepopup="true"], [data-automation-id="activeListContainer"]';
export const OPTION_BODY = '[data-automation-id="promptOption"]';
export const LEAF = '[data-automation-id="promptLeafNode"]';
export const OPTION = `${OPTION_BODY}, ${LEAF}`;

export const workdayList = {
  id: "workday_list",
  box: BOX,
  popup: POPUPS,
  option: OPTION,
  detect: (el) => el?.tagName !== "INPUT" && !!el?.closest?.(BOX) && !!el.matches?.('button[aria-haspopup="listbox"], [role=combobox]'),
};
