// A Workday "Type to Add Skills" search prompt and résumé card that behave
// like the live ones the 0.60.0 tester met (spec 055 row 4), for the lab and
// for the tester's saved My Experience pages (which hold markup, no code).
// The markup is Workday's own as recorded (data-automation-id, roles, labels);
// nothing here is invented beyond the skill names the "server" knows.
//
// Live Workday, unlike the frozen copies earlier fixes were tested on:
// - a search asks Workday's server after Enter (keyCode 13): the results
//   come later (`delayMs`); until then the list says "No Items."
//   (`searching: "noItems"`, the default) or still shows what the LAST
//   search found (`searching: "stale"`);
// - a search with ONE result: Workday adds it as a chip by itself;
// - the list is ONE pop-up, kept open after a pick (a tester's page was saved
//   with it still open, saying "No Items."), its rows drawn again per search;
// - a pick adds a chip, ticks the row, may hide the search box
//   (data-automation-hiddensearch="true") and may draw the box again
//   (`redraw`: a new input with the same id, focus lost);
// - the typed text stays in the box after a pick (`keepText`).
// Options (set window.__wdSimOptions before this runs, or ?wdSim=<json>):
//   delayMs, searching, catalog (string[]), redraw, keepText, outsideCloses
//   (a click elsewhere closes the list; off by default: the saved page kept
//   it open; Escape in the box always closes it).
// window.__wdSim: {searches, uploads, chips(), open()}.
(() => {
  if (window.__wdSim) return;
  const fromUrl = (() => {
    try {
      return JSON.parse(new URLSearchParams(location.search).get("wdSim") || "{}");
    } catch {
      return {};
    }
  })();
  const opts = {
    delayMs: 900,
    searching: "noItems",
    redraw: true,
    keepText: true,
    outsideCloses: false,
    // What Workday's server finds (its own names). A search finds the
    // entries holding each word typed; "basic Airflow" finds nothing.
    catalog: [
      "Linux",
      "Linux Administration",
      "Server Hardware",
      "Server Hardware Maintenance",
      "Structured Cabling",
      "Structured Cabling Installation",
      "Data Center Infrastructure Management (DCIM)",
      "DCIM Software",
      "Jira",
      "Jira Administration",
      "SQL",
      "SQL Server Reporting Services (SSRS)",
      "Microsoft SQL Server",
      "Python (Programming Language)",
      "Python Scripting",
      "Apache Airflow",
      "AWS",
      "Microsoft Excel",
      "Excel Macros",
      "Microsoft Power BI",
      "Power BI Dashboards",
      "TCP/IP",
      "TCP/IP Networking",
    ],
    ...(window.__wdSimOptions || {}),
    ...fromUrl,
  };
  const sim = { searches: [], uploads: [], opts };
  window.__wdSim = sim;

  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const FIELD = '[data-automation-id="formField-skills"]';
  let pop = null; // the one pop-up (Workday's responsiveMonikerPrompt)
  let asked = 0; // only the latest search's results are ever drawn

  const field = () => document.querySelector(FIELD);
  const container = () => field()?.querySelector('[data-automation-id="multiSelectContainer"]');
  const input = () => field()?.querySelector('input[id="skills--skills"], input[data-uxi-widget-type="selectinput"]');
  const chipList = () => field()?.querySelector('[data-automation-id="selectedItemList"]');
  sim.chips = () => [...(chipList()?.querySelectorAll('[data-automation-id="selectedItem"]') || [])].map((c) => c.querySelector('[data-automation-id="promptOption"]')?.getAttribute("data-automation-label") || c.textContent.trim());
  sim.open = () => !!pop?.isConnected;

  function setAria(text) {
    const a = field()?.querySelector('[data-automation-id="promptAriaInstruction"]');
    if (a) a.textContent = text;
  }

  function addChip(label) {
    const list = chipList();
    if (!list || sim.chips().includes(label)) return;
    const id = container()?.id || "";
    const li = document.createElement("li");
    li.setAttribute("role", "presentation");
    li.setAttribute("data-automation-id", "menuItem");
    li.setAttribute("data-automation-selected", "false");
    li.setAttribute("data-uxi-widget-type", "selectinputlistitem");
    li.setAttribute("data-uxi-multiselect-id", id);
    li.innerHTML =
      `<div aria-posinset="1" aria-setsize="1" id="pill-${esc(label)}" tabindex="-1" aria-label="${esc(label)}, press delete to clear value." role="option" data-automation-id="selectedItem" dir="ltr">` +
      `<div data-automation-id="DELETE_charm" role="presentation" aria-hidden="true" tabindex="-1">x</div>` +
      `<p data-automation-id="promptOption" data-automation-label="${esc(label)}">${esc(label)}</p></div>`;
    li.querySelector('[data-automation-id="DELETE_charm"]').addEventListener("click", () => {
      li.remove();
      setAria(`${sim.chips().length} items selected`);
    });
    list.appendChild(li);
    setAria(`${sim.chips().length} item${sim.chips().length === 1 ? "" : "s"} selected, ${sim.chips().join(", ")}`);
  }

  function rowHtml(label, i) {
    const checked = sim.chips().includes(label) ? "Checked" : "Not Checked";
    return (
      `<div aria-setsize="1" id="menuItem-${i}" data-automation-id="menuItem" tabindex="-1" role="option" aria-posinset="${i + 1}" aria-label="${esc(label)}" aria-selected="false" data-automation-selected="false" style="height: 32px;">` +
      `<div data-automation-id="promptLeafNode" tabindex="-1" data-automation-checked="${checked}" data-uxi-widget-type="multiselectlistitem" data-uxi-multiselectlistitem-index="${i}">` +
      `<div data-automation-id="promptOption" data-automation-label="${esc(label)}">${esc(label)}</div></div></div>`
    );
  }

  function listen(p) {
    p.addEventListener("click", (e) => {
      const row = e.target.closest?.('[data-automation-id="menuItem"]');
      const label = row?.querySelector('[data-automation-id="promptOption"]')?.getAttribute("data-automation-label");
      if (!label || label === "No Items.") return;
      pick(label);
    });
  }

  // A list the saved page still had open (its last search's rows): the same one.
  function adopt() {
    const id = container()?.id;
    const prompt = id && document.querySelector(`[data-automation-id="responsiveMonikerPrompt"][data-automation-mode="react"][data-associated-widget="${CSS.escape(id)}"]`);
    if (!prompt) return;
    pop = prompt.closest("[data-behavior-click-outside-close]") || prompt;
    listen(pop);
  }

  function draw(labels) {
    const id = container()?.id || "";
    if (!pop?.isConnected) {
      pop = document.createElement("div");
      pop.setAttribute("data-behavior-click-outside-close", "topmost");
      pop.style.cssText = "position:absolute;z-index:30;background:#fff;border:2px solid #00285a;max-width:344px;";
      pop.innerHTML =
        `<div><div data-associated-widget="${esc(id)}" data-automation-mode="react" data-automation-type="multiSelectPrompt" data-automation-id="responsiveMonikerPrompt" data-uxi-widget-type="prompt" data-uxi-prompt-type="multiselect">` +
        `<div data-uxi-widget-type="multiselectlist"><div data-automation-id="activeListContainer" aria-label="Options Expanded" role="listbox" tabindex="-1"></div></div></div></div>`;
      const r = (input() || field()).getBoundingClientRect();
      pop.style.left = `${r.left + scrollX}px`;
      pop.style.top = `${r.bottom + scrollY}px`;
      document.body.appendChild(pop);
      listen(pop);
      setAria("Expanded");
    }
    const list = pop.querySelector('[data-automation-id="activeListContainer"]');
    list.innerHTML = (labels.length ? labels : ["No Items."]).map(rowHtml).join("");
  }

  function close() {
    if (!pop?.isConnected) return;
    pop.remove();
    pop = null;
    setAria(`${sim.chips().length} items selected`);
  }
  sim.close = close;

  function pick(label) {
    addChip(label);
    // The row shows ticked; the list stays open (as on the saved page).
    for (const leaf of pop?.querySelectorAll('[data-automation-id="promptLeafNode"]') || []) {
      if (leaf.querySelector('[data-automation-id="promptOption"]')?.getAttribute("data-automation-label") === label) leaf.setAttribute("data-automation-checked", "Checked");
    }
    const old = input();
    const typed = old?.value || "";
    const box = old?.closest('[data-automation-hiddensearch]');
    if (box) box.setAttribute("data-automation-hiddensearch", "true");
    if (opts.redraw && old) {
      // Workday draws the box again: same id, a new element; focus is lost.
      const fresh = old.cloneNode(false);
      fresh.value = opts.keepText ? typed : "";
      old.replaceWith(fresh);
      wire(fresh);
    } else if (old && !opts.keepText) old.value = "";
  }

  function search(q) {
    const n = ++asked;
    sim.searches.push(q);
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = words.length ? opts.catalog.filter((c) => words.every((w) => c.toLowerCase().includes(w))) : opts.catalog.slice(0, 8);
    // The server answers later: till then "No Items." (or the last search's rows).
    if (opts.searching === "noItems" || !pop?.isConnected) draw([]);
    setTimeout(() => {
      if (n !== asked || !field()) return;
      draw(hits);
      // One result: Workday takes it by itself.
      if (hits.length === 1) pick(hits[0]);
    }, opts.delayMs);
  }

  function wire(el) {
    if (!el || el.__wdSim) return;
    el.__wdSim = true;
    el.addEventListener("keydown", (e) => {
      if (!el.isConnected) return; // a box drawn over is dead
      if (e.key === "Escape" && e.keyCode === 27) return close();
      if (e.key !== "Enter" || e.keyCode !== 13) return;
      e.preventDefault();
      const box = el.closest('[data-automation-hiddensearch]');
      if (box) box.setAttribute("data-automation-hiddensearch", "false");
      search(el.value.trim());
    });
  }

  // A press elsewhere on the page may close the list (Workday's "click outside").
  document.addEventListener(
    "mousedown",
    (e) => {
      if (!opts.outsideCloses || !pop?.isConnected) return;
      if (pop.contains(e.target) || field()?.contains(e.target)) return;
      close();
    },
    true,
  );

  // The résumé card: Workday reads the file from its box, empties the box and
  // lists the file in its card (each one sent, even the same file twice).
  function wireUploads() {
    for (const box of document.querySelectorAll('input[type="file"][data-automation-id="file-upload-input-ref"]')) {
      if (box.__wdSim) continue;
      box.__wdSim = true;
      box.addEventListener("change", () => {
        const names = [...(box.files || [])].map((f) => f.name);
        box.value = "";
        sim.uploads.push(...names);
        const card = box.closest('[data-automation-id="attachments-FileUpload"]');
        if (!card) return;
        let list = card.querySelector('[data-automation-id="file-upload-item"]')?.parentElement;
        if (!list) {
          list = document.createElement("div");
          card.appendChild(list);
        }
        for (const name of names) {
          list.insertAdjacentHTML(
            "beforeend",
            `<div data-automation-id="file-upload-item"><div><div data-automation-id="file-upload-item-name">${esc(name)}</div><div>1 KB</div>` +
              `<div data-automation-id="file-upload-successful">Successfully Uploaded!</div></div>` +
              `<button type="button" data-automation-id="delete-file" aria-label="Delete ${esc(name)}" title="Delete">x</button></div>`,
          );
        }
      });
    }
  }
  sim.uploadedNames = () => [...document.querySelectorAll('[data-automation-id="file-upload-item-name"]')].map((n) => n.textContent.trim());

  const start = () => {
    adopt();
    wire(input());
    wireUploads();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
