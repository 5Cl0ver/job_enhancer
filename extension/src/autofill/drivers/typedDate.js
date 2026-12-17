// A date box you can type in, of any calendar library (085 B1): a plain text
// <input> whose placeholder says the date's format ("MM/DD/YYYY",
// "DD.MM.YYYY", "YYYY-MM-DD") — MUI's DatePicker, a flatpickr box with
// allowInput, Ant's picker with a format placeholder, a hand-made box. It
// takes the date typed in that format (widgets.js writePickerDate, the same
// writer and read-back as react-datepicker's); its calendar is only ever
// closed with Escape, never clicked through. A read-only calendar box (the
// flatpickr default) is NOT this: it can't be typed in, so scan.js lists it
// for the user ("unknown_widget").
// Used only with the answer matcher's switch on (scan.js `universal`).
import { pickerFormat } from "./reactDatepicker.js";

// The calendars these libraries open beside the box, while they show.
export const POPUP = [
  ".react-datepicker-popper",
  ".flatpickr-calendar.open",
  ".ant-picker-dropdown:not(.ant-picker-dropdown-hidden)",
  ".MuiPickersPopper-root",
  ".MuiPopper-root [role=grid]",
  "[role=dialog] [role=grid]",
].join(", ");

/** A text box (not read-only) that says its date format in its placeholder. */
function detect(el) {
  if (el?.tagName !== "INPUT" || el.readOnly) return false;
  const type = (el.getAttribute("type") || "text").toLowerCase();
  return type === "text" && !!pickerFormat(el);
}

export const typedDate = { id: "typed_date", popup: POPUP, detect };
