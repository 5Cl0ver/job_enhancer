// Widget drivers (072 D2): what each dropdown library looks like on a page —
// how to tell it, where its options and its choice are, what "nothing found"
// looks like. scan.js reads boxes with them; widgets.js opens, chooses and
// checks with them. DOM shapes only: never a site's address.
//
// A driver: {id, detect(el), box?, popup?, option?, chosen?, empty?}.
// `driverFor(field)` names the one a box is (the fill record's `driver`).
import { icimsDrawn } from "./icimsDrawn.js";
import { rcSelect } from "./rcSelect.js";
import { reactDatepicker } from "./reactDatepicker.js";
import { reactSelect } from "./reactSelect.js";
import { select2 } from "./select2.js";
import { shadowList } from "./shadowList.js";
import { workdayList } from "./workdayList.js";
import { workdayPrompt } from "./workdayPrompt.js";

export { icimsDrawn, standIn, inStandInList, DRAWN } from "./icimsDrawn.js";
export { rcSelect } from "./rcSelect.js";
export { reactDatepicker, pickerFormat, pickerLabel, pickerText, swappable } from "./reactDatepicker.js";
export { reactSelect } from "./reactSelect.js";
export { select2, select2Source, select2Chosen, searchBoxOpen } from "./select2.js";
export { shadowList, isListTrigger, listHosts, LIST_TRIGGER } from "./shadowList.js";
export { workdayList } from "./workdayList.js";
export { workdayPrompt, PROMPT_BOX, CHIP, CHIP_LIST } from "./workdayPrompt.js";
// 085 B1, with the answer matcher's switch on only: a date box typed in its
// own format, and a date asked in separate month / day / year boxes. Named in
// the fill record by the box itself (`field.driverId`), never by DRIVERS.
export { typedDate } from "./typedDate.js";
export { splitDate, dateGroups, datePart, monthOf } from "./splitDate.js";

/** In the order they're told apart: the most particular shape first. */
export const DRIVERS = [workdayPrompt, shadowList, select2, icimsDrawn, rcSelect, workdayList, reactDatepicker, reactSelect];

/** The box around a list's input: a known library's control wrapper. */
export const KNOWN_BOX = [reactSelect.box, rcSelect.box, workdayList.box].join(", ");
/** Where a list's chosen option shows beside its input. */
export const CHOSEN = [reactSelect.chosen, rcSelect.chosen].join(", ");
/** A list's options: plain ARIA ones, and each library's own rows. */
export const OPTION = `[role="option"], ${workdayList.option}, ${rcSelect.option}, ${select2.option}`;
/** A list that says it found nothing ("No data", "No options"). */
export const EMPTY_LIST = [rcSelect.empty, reactSelect.empty].join(", ");

/** The driver a box is, or null (a plain <select>, a text box, a list or date box no driver knows). */
export function driverFor(field) {
  const el = field?.el;
  if (!el || !["combobox", "chips", "date"].includes(field.kind)) return null;
  try {
    return DRIVERS.find((d) => d.detect(el)) || null;
  } catch {
    return null;
  }
}
