// The page as a person sees it, and a person's hands on it (spec 091).
//
// readQuestions(): every question on the page (all frames, open shadow
// roots), each with its words, kind, choices and what is in it now. This is
// the scoreboard's OWN reading of the page: a box Job Catcher never noticed
// still counts as a question that was missed.
//
// answer(): type or pick the way a person does (real mouse and keys, so the
// page and Job Catcher see trusted input). Never an agree / consent / submit
// control.
import { sleep } from "./browser.mjs";

/** Runs in the page. Tags each control `data-carry-q="<id>"` so answer() can find it again. */
function readFrame(prefix) {
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const text = (el) => clean(el?.innerText ?? el?.textContent);
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
  };
  const CONTROL = "input, select, textarea, [role=combobox], [role=radio], [role=checkbox], [role=switch], [contenteditable=true]";
  const deep = (root, sel, acc = []) => {
    for (const el of root.querySelectorAll(sel)) acc.push(el);
    for (const host of root.querySelectorAll("*")) if (host.shadowRoot) deep(host.shadowRoot, sel, acc);
    return acc;
  };
  const byId = (el, id) => {
    const root = el.getRootNode();
    return (root.getElementById ? root.getElementById(id) : null) || document.getElementById(id);
  };
  const labelledBy = (el) => {
    const ids = el.getAttribute?.("aria-labelledby");
    return ids ? clean(ids.split(/\s+/).map((id) => text(byId(el, id))).join(" ")) : "";
  };
  // Words before a block that ask its question: the nearest earlier text that holds no control of its own.
  const wordsBefore = (el, stop) => {
    for (let a = el, i = 0; a && a !== stop && i < 8; a = a.parentElement, i++) {
      for (let p = a.previousElementSibling, j = 0; p && j < 3; p = p.previousElementSibling, j++) {
        if (p.matches?.("script, style, svg, img, button, input, select, textarea")) continue;
        const t = text(p);
        if (t && t.length <= 600 && !p.querySelector(CONTROL)) return t;
        if (p.querySelector(CONTROL)) break;
      }
    }
    return "";
  };
  const optionWords = (el) => {
    const lab = el.closest("label") || (el.id && byId(el, el.id) && el.getRootNode().querySelector?.(`label[for="${CSS.escape(el.id)}"]`));
    return text(lab) || labelledBy(el) || clean(el.getAttribute("aria-label")) || text(el) || el.value || "";
  };
  // A label's words without the control it wraps (a wrapped list would add every choice).
  const bare = (lab) => {
    if (!lab.querySelector("select, textarea, input, [role=listbox], [role=combobox]")) return text(lab);
    const copy = lab.cloneNode(true);
    for (const c of copy.querySelectorAll("select, textarea, input, [role=listbox], [role=combobox], option")) c.remove();
    return clean(copy.textContent);
  };
  const single = (el) => {
    const own = labelledBy(el);
    if (own) return own;
    if (el.labels?.length && bare(el.labels[0])) return bare(el.labels[0]);
    if (el.id) {
      const lab = el.getRootNode().querySelector?.(`label[for="${CSS.escape(el.id)}"]`);
      if (lab) return text(lab);
    }
    const aria = clean(el.getAttribute("aria-label"));
    if (aria && !/^(select|choose|search|type)\b/i.test(aria)) return aria;
    const wrap = el.closest("label");
    if (wrap && bare(wrap)) return bare(wrap);
    // A custom control: its field block's own label.
    for (let a = el.parentElement, i = 0; a && i < 6; a = a.parentElement, i++) {
      const lab = [...a.querySelectorAll("label, legend, [class*=label i], [class*=question i], [class*=title i]")].find((l) => !l.contains(el) && text(l) && !l.querySelector(CONTROL));
      if (lab && a.querySelectorAll(CONTROL).length <= 3) return text(lab);
    }
    return wordsBefore(el) || aria || clean(el.placeholder) || clean(el.name) || "";
  };
  const groupWords = (els) => {
    const first = els[0];
    const box = first.closest("fieldset, [role=radiogroup], [role=group]");
    if (box) {
      const own = labelledBy(box) || text(box.querySelector(":scope > legend, legend")) || clean(box.getAttribute("aria-label"));
      if (own) return own;
    }
    // The smallest block that holds every option: the words just before it, or its own heading.
    let block = first.parentElement;
    while (block && !els.every((e) => block.contains(e))) block = block.parentElement;
    for (let a = block, i = 0; a && i < 4; a = a.parentElement, i++) {
      const lab = [...a.querySelectorAll("label, legend, h2, h3, h4, p, span, div")].find((l) => !els.some((e) => l.contains(e) || e.contains(l)) && !l.querySelector(CONTROL) && text(l) && text(l).length <= 600 && l.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (lab) return text(lab);
    }
    return wordsBefore(block || first);
  };

  const out = [];
  let n = 0;
  const tag = (el, id) => el.setAttribute("data-carry-q", id);
  const controls = deep(document, CONTROL).filter((el) => {
    const t = (el.tagName === "INPUT" ? el.type || "text" : "").toLowerCase();
    return !["hidden", "submit", "button", "image", "reset"].includes(t);
  });
  const done = new Set();
  // Choices first: radios and tick boxes that share a name or a group box are one question.
  const choice = controls.filter((el) => ["radio", "checkbox"].includes((el.type || el.getAttribute("role") || "").toLowerCase()));
  const groups = new Map();
  for (const el of choice) {
    const kind = (el.type || el.getAttribute("role")).toLowerCase();
    const box = el.closest("fieldset, [role=radiogroup], [role=group]");
    const key = el.name ? `n:${kind}:${el.name}` : box ? box : el;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(el);
  }
  for (const els of groups.values()) {
    els.forEach((e) => done.add(e));
    const kind = (els[0].type || els[0].getAttribute("role")).toLowerCase();
    const shown = els.some((e) => visible(e) || visible(e.closest("label")) || visible(e.parentElement));
    const id = `${prefix}q${n++}`;
    const options = els.map((e) => clean(optionWords(e)));
    const on = (e) => (e.tagName === "INPUT" ? e.checked : e.getAttribute("aria-checked") === "true");
    els.forEach((e, i) => e.setAttribute("data-carry-q", `${id}.${i}`));
    const lone = els.length === 1 && kind === "checkbox";
    out.push({
      id,
      label: (lone ? groupWords(els) || options[0] : groupWords(els)).slice(0, 400),
      kind: lone ? "checkbox" : kind === "radio" ? "radio" : "checkbox_list",
      options,
      value: els.filter(on).map((e) => clean(optionWords(e))),
      required: els.some((e) => e.required || e.getAttribute("aria-required") === "true"),
      visible: shown,
    });
  }
  for (const el of controls) {
    if (done.has(el)) continue;
    const t = el.tagName.toLowerCase();
    const role = (el.getAttribute("role") || "").toLowerCase();
    const type = t === "input" ? (el.type || "text").toLowerCase() : t;
    // A custom list's inner search box is part of the list, not a question of its own.
    if (t !== "select" && role !== "combobox" && el.closest("[role=listbox], [role=menu]")) continue;
    const id = `${prefix}q${n++}`;
    tag(el, id);
    const row = { id, label: single(el).slice(0, 400), kind: type === "file" ? "file" : t === "select" ? "select" : role === "combobox" || el.getAttribute("aria-autocomplete") ? "combobox" : t === "textarea" ? "textarea" : type, options: [], required: !!(el.required || el.getAttribute("aria-required") === "true"), visible: visible(el) };
    if (type === "file") {
      row.value = [...(el.files || [])].map((f) => f.name).join(", ");
      // The file's name as the page shows it after an upload the site took over.
      const block = el.closest("[class*=upload i], [class*=file i], [class*=attach i], [class*=resume i], .field, li, fieldset") || el.parentElement;
      row.shown = (text(block).match(/[\w .()-]+\.(pdf|docx?|rtf|txt)\b/i) || [""])[0].trim();
      row.visible = row.visible || visible(block);
    } else if (t === "select") {
      row.options = [...el.options].map((o) => clean(o.text)).filter(Boolean).slice(0, 120);
      row.value = el.multiple ? [...el.selectedOptions].map((o) => clean(o.text)) : el.selectedIndex >= 0 && el.options[el.selectedIndex].value !== "" ? clean(el.options[el.selectedIndex]?.text) : "";
    } else if (t === "input" || t === "textarea") {
      row.value = el.value || "";
    } else {
      row.value = clean(el.getAttribute("aria-valuetext") || el.textContent).slice(0, 300);
    }
    // A list the site draws itself over a hidden <select>: the choice is on its own button.
    if (t === "select" && !row.value && (!row.visible || el.options.length === 0)) {
      for (let a = el.parentElement, i = 0; a && i < 4 && !row.value; a = a.parentElement, i++) {
        if (a.querySelectorAll("select").length > 1) break;
        const face = a.querySelector('[class*="Toggle__content"], [class*="selected-value" i], button[aria-haspopup="listbox"], [role=button][aria-haspopup="listbox"]');
        if (!face) continue;
        const shown = text(face);
        if (shown && !/^(-+|—+|select|choose|please select|pick)\b/i.test(shown) && shown.length <= 120) row.value = shown;
        row.visible = row.visible || visible(face);
        row.drawn = true;
      }
    }
    // react-select and its kin keep the choice beside the input.
    const ctl = el.closest('[class*="select__control"], [class*="-control"], [class*="select-shell"], [class*="Select"]');
    const picked = ctl ? [...ctl.querySelectorAll('[class*="single-value"], [class*="singleValue"], [class*="multi-value__label"], [class*="multiValue"] [class*="label"]')].map(text).filter(Boolean) : [];
    if (picked.length) row.value = picked.length === 1 ? picked[0] : picked;
    out.push(row);
  }
  // Yes / No as plain buttons (Ashby): a pair of buttons that is a question.
  const paired = new Set();
  for (const btn of deep(document, "button")) {
    if (!/^(yes|no)$/i.test(text(btn)) || paired.has(btn)) continue;
    const mates = [...btn.parentElement.querySelectorAll(":scope > button")].filter((b) => /^(yes|no)$/i.test(text(b)));
    if (mates.length !== 2) continue;
    mates.forEach((b) => paired.add(b));
    const id = `${prefix}q${n++}`;
    mates.forEach((b, i) => b.setAttribute("data-carry-q", `${id}.${i}`));
    const on = (b) => b.getAttribute("aria-pressed") === "true" || b.getAttribute("aria-checked") === "true" || /(^|[\s_-])(active|selected|checked)([\s_-]|$)/i.test(String(b.className));
    const field = btn.closest("[class*=fieldEntry i], [class*=field i], fieldset, li") || btn.parentElement;
    const lab = field.querySelector("label, legend, [class*=label i], [class*=question i]");
    out.push({ id, label: (text(lab) || wordsBefore(btn.parentElement)).slice(0, 400), kind: "buttons", options: mates.map(text), value: mates.filter(on).map(text), required: false, visible: visible(btn) });
  }
  return out;
}

/** Every question on the page, all frames. Each: {id, frame, label, kind, options, value, required, visible}. */
export async function readQuestions(page) {
  const all = [];
  const frames = page.frames();
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (/^(about:blank|chrome-extension:)/.test(f.url()) && f !== page.mainFrame()) continue;
    const rows = await Promise.race([f.evaluate(readFrame, `f${i}`).catch(() => null), sleep(8000).then(() => null)]);
    for (const r of rows || []) all.push({ ...r, frame: i });
  }
  return merged(all);
}

const flat = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const TEXTY = new Set(["text", "search", "tel", "email", "number", "url", ""]);

/**
 * A custom list is often two controls under one label (the list's own input
 * and a helper input beside it): one question, not two. The list is kept;
 * whichever holds the answer gives the value.
 */
function merged(rows) {
  const out = [];
  for (const r of rows) {
    const prev = out[out.length - 1];
    const pair = prev && prev.frame === r.frame && flat(prev.label) && flat(prev.label) === flat(r.label) && ((prev.kind === "combobox" && TEXTY.has(r.kind)) || (r.kind === "combobox" && TEXTY.has(prev.kind)));
    const empty = (q) => (Array.isArray(q.value) ? !q.value.length : !String(q.value ?? "").trim());
    if (pair && (empty(prev) || empty(r) || String(prev.value) === String(r.value))) {
      const list = prev.kind === "combobox" ? prev : r;
      const other = list === prev ? r : prev;
      // A phone's country list beside its number box is not the same question: the number box wins.
      const keep = /phone|mobile|tel/i.test(list.label) && other.kind === "tel" ? other : list;
      const drop = keep === list ? other : list;
      out[out.length - 1] = { ...keep, value: empty(keep) ? drop.value : keep.value, visible: keep.visible || drop.visible, required: keep.required || drop.required, twin: drop.id };
      continue;
    }
    // The same choices drawn twice (the real inputs and the site's own drawn ones): one question.
    const CHOICE = new Set(["radio", "checkbox_list"]);
    if (prev && prev.frame === r.frame && CHOICE.has(prev.kind) && CHOICE.has(r.kind) && flat(prev.label) && flat(prev.label) === flat(r.label) && prev.options.length === r.options.length) {
      const short = (q) => q.options.join("").length;
      const keep = short(r) < short(prev) ? r : prev;
      const drop = keep === r ? prev : r;
      out[out.length - 1] = { ...keep, value: keep.value.length ? keep.value : drop.value.map((v) => keep.options[drop.options.indexOf(v)] ?? v), visible: keep.visible || drop.visible, required: keep.required || drop.required, twin: drop.id };
      continue;
    }
    out.push(r);
  }
  // Yes / No buttons keep a hidden tick box of their own: the buttons are the question.
  const buttons = out.filter((q) => q.kind === "buttons");
  return out.filter((q) => !(q.kind === "checkbox" && buttons.some((b) => b.frame === q.frame && flat(b.label) === flat(q.label))));
}

export const isEmpty = (q) => (Array.isArray(q.value) ? q.value.length === 0 : !String(q.value ?? "").trim()) && !(q.kind === "file" && q.shown);

// Never a control a person should think twice about.
const NEVER = /agree|consent|certif|acknowledg|privacy|terms|sign(ature)?\b|submit|captcha|password/i;

/**
 * Answer one question as a person would.
 * @param q a row from readQuestions (read just before, so its tags are on the page)
 * @param want {text?: string, option?: string} what to type, or the choice to pick (its exact words)
 * @returns {Promise<{ok: boolean, how?: string, why?: string}>}
 */
export async function answer(page, q, want) {
  if (NEVER.test(q.label)) return { ok: false, why: "never_touched" };
  const frame = page.frames()[q.frame];
  if (!frame) return { ok: false, why: "frame_gone" };
  const at = (suffix = "") => frame.locator(`[data-carry-q="${q.id}${suffix}"]`).first();
  try {
    if (["radio", "checkbox_list", "checkbox", "buttons"].includes(q.kind)) {
      const i = q.options.findIndex((o) => o === want.option);
      if (i < 0) return { ok: false, why: "no_such_choice" };
      const el = at(`.${i}`);
      await el.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
      if (q.kind === "buttons") {
        await el.click({ timeout: 4000 });
        return { ok: true, how: "button" };
      }
      const id = await el.getAttribute("id").catch(() => null);
      const wrap = frame.locator(`label:has([data-carry-q="${q.id}.${i}"])`).first();
      const forLab = id ? frame.locator(`label[for="${id.replace(/"/g, '\\"')}"]`).first() : null;
      if (await wrap.count()) await wrap.click({ timeout: 4000 });
      else if (forLab && (await forLab.count()) && (await forLab.isVisible().catch(() => false))) await forLab.click({ timeout: 4000 });
      else await el.click({ timeout: 4000, force: true });
      return { ok: true, how: "click" };
    }
    const el = at();
    await el.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
    if (q.kind === "select") {
      // A person's pick: focus the list and move with the arrow keys (trusted change events).
      await el.focus();
      const n = await el.evaluate((s) => s.options.length);
      await el.press("Home").catch(() => {});
      for (let k = 0; k <= n; k++) {
        const cur = await el.evaluate((s) => (s.options[s.selectedIndex]?.text || "").replace(/\s+/g, " ").trim());
        if (cur === want.option) break;
        await el.press("ArrowDown");
      }
      await el.press("Tab").catch(() => {});
      const now = await el.evaluate((s) => (s.options[s.selectedIndex]?.text || "").replace(/\s+/g, " ").trim());
      return now === want.option ? { ok: true, how: "select" } : { ok: false, why: "select_did_not_land" };
    }
    if (q.kind === "combobox") {
      await el.click({ timeout: 4000 });
      await sleep(500);
      const list = () => frame.locator('[role=option], [class*="select__option"], [class*="-option"], li[role=menuitem]').filter({ visible: true });
      let options = await list().allInnerTexts().catch(() => []);
      const seek = want.option || want.text || "";
      if (!options.length || (want.option && !options.some((o) => o.replace(/\s+/g, " ").trim() === want.option))) {
        await page.keyboard.type(seek.slice(0, 24), { delay: 35 });
        await sleep(1400);
        options = await list().allInnerTexts().catch(() => []);
      }
      const words = options.map((o) => o.replace(/\s+/g, " ").trim());
      let i = want.option ? words.findIndex((o) => o === want.option) : -1;
      if (i < 0 && want.pick) i = words.findIndex((o) => want.pick(o));
      if (i < 0) {
        await page.keyboard.press("Escape").catch(() => {});
        return { ok: false, why: "no_such_choice", saw: words.slice(0, 12) };
      }
      await list().nth(i).click({ timeout: 4000 });
      return { ok: true, how: "list", picked: words[i] };
    }
    if (q.kind === "file") return { ok: false, why: "file" };
    await el.click({ timeout: 4000 });
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Backspace");
    await page.keyboard.type(String(want.text), { delay: 25 });
    await page.keyboard.press("Tab").catch(() => {});
    return { ok: true, how: "typed" };
  } catch (e) {
    return { ok: false, why: String(e?.message || e).split("\n")[0].slice(0, 160) };
  }
}

/** A custom list's choices, read by opening it for a moment (a person's look), then closed. */
export async function peekChoices(page, q) {
  const frame = page.frames()[q.frame];
  if (!frame || q.kind !== "combobox") return [];
  const el = frame.locator(`[data-carry-q="${q.id}"]`).first();
  try {
    await el.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
    await el.click({ timeout: 3000 });
    await sleep(450);
    const words = await frame.locator('[role=option], [class*="select__option"], [class*="-option"]').filter({ visible: true }).allInnerTexts().catch(() => []);
    await page.keyboard.press("Escape").catch(() => {});
    await page.keyboard.press("Tab").catch(() => {});
    return words.map((o) => o.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 120);
  } catch {
    return [];
  }
}
