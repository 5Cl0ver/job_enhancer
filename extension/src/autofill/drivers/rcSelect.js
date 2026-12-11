// Ant Design's Select / rc-select (Dayforce, spec 041): the list its box
// points at is a hidden one for screen readers that holds a few values; the
// options people see and click are rows beside it in the same pop-up. A list
// on its way out (its closing animation) is closed.

export const ROOT = ".ant-select, .rc-select";
export const BOX = ".ant-select-selector, .rc-select-selector";
export const POPUP = ".ant-select-dropdown, .rc-select-dropdown";
export const OPTION = ".ant-select-item-option, .rc-select-item-option";
export const CHOSEN = ".ant-select-selection-item, .rc-select-selection-item";
export const EMPTY = ".ant-select-item-empty, .rc-select-item-empty";
/** Its own search box (type=search role=combobox). */
export const SEARCH = '.ant-select input[role="combobox"], .rc-select input[role="combobox"]';
export const CLOSING = /-leave\b|-dropdown-hidden\b/;
export const DISABLED = /-item-option-disabled\b/;

export const rcSelect = {
  id: "rc_select",
  box: BOX,
  popup: POPUP,
  option: OPTION,
  chosen: CHOSEN,
  empty: EMPTY,
  detect: (el) => !!el?.closest?.(ROOT),
};
