// Workday's search prompt (a multiselect: "How Did You Hear About Us?",
// skills, schools; spec 036): formField-… > multiselectInputContainer >
// ul[selectedItemList] + input. What counts is the chips it adds, never the
// text typed in its search box (Workday clears that on blur).

export const PROMPT_BOX = '[data-automation-id="multiselectInputContainer"], [data-automation-id="multiSelectContainer"], [data-uxi-widget-type="multiselect"]';
export const CHIP = '[data-automation-id="selectedItem"], ul[data-automation-id="selectedItemList"] > li';
export const CHIP_LIST = '[data-automation-id="selectedItemList"]';

export const workdayPrompt = {
  id: "workday_prompt",
  box: PROMPT_BOX,
  chip: CHIP,
  detect: (el) => el?.tagName === "INPUT" && (el.getAttribute("data-uxi-widget-type") === "selectinput" || !!el.closest?.(PROMPT_BOX)),
};
