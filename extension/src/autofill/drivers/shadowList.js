// A dropdown a web component draws inside its own shadow root (spec 060 D):
// the box a person presses is role="button" with aria-expanded (never a
// <button> or a combobox), and its list ([role=listbox], hidden until the
// press) sits beside it in the same shadow root. The question is on the
// component itself — or on the component around it — never inside.

export const LIST_TRIGGER = '[role="button"][aria-expanded]:not(button), [role="button"][aria-haspopup="listbox"]:not(button)';
const listTriggers = new WeakSet(); // once read as a list, a list while its pane is moved elsewhere (open)

/** Is this the pressable box of a list drawn inside a shadow root? */
export function isListTrigger(el) {
  if (listTriggers.has(el)) return true;
  if (!el.matches?.(LIST_TRIGGER)) return false;
  const root = el.getRootNode?.();
  if (!root?.host || root.querySelector(LIST_TRIGGER) !== el || !root.querySelector('[role="listbox"]')) return false;
  listTriggers.add(el);
  return true;
}

/** The components a shadow-root list sits in, innermost first (at most 3). */
export function listHosts(el) {
  const hosts = [];
  for (let host = el.getRootNode?.()?.host; host && hosts.length < 3; host = host.getRootNode?.()?.host) hosts.push(host);
  return hosts;
}

export const shadowList = {
  id: "shadow_list",
  detect: (el) => isListTrigger(el),
};
