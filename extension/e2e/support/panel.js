// Panel helpers shared by the e2e tests.

/**
 * Open one of the panel's three lines (spec 061): "Filled and checked",
 * "Check these" and "Need you" are summary lines with a count; Filled starts
 * folded, and the other two do while the quick-card deck is showing.
 */
export async function openList(panel, name) {
  const button = panel.getByRole("heading", { name }).getByRole("button");
  if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
}
