// Spec 093: the rule, hardened ("never again, by name, by number, by
// anything"). Every input the attackers tried is in the shared cases file
// (backend/tests/data/ssn_cases.json), with the verdict the app's copy of
// the rule gives too (backend/tests/test_ssn_guard_093.py). Only made-up
// numbers (123-45-6789, 900-12-4471).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DIGIT_ZEROS, REMOVED, hasSsnShape, holdsSsn, idBoxWords, idNameWords, isSsnValue, isSsnValueOf, nineOkWords, scrubDeep, scrubHtml, scrubOut, scrubSsn } from "../src/autofill/classify/ssn.js";
import { asksForSecret, namesASecret, neverKeep, neverKeepIn, secretAnswer, secretField, secretKind } from "../src/autofill/classify/secrets.js";
import { Window } from "happy-dom";
import { readdirSync } from "node:fs";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { createSession } from "../src/autofill/session.js";
import { collectFields, questionFor } from "../src/autofill/scan.js";
import { privateBoxes } from "../src/autofill/privateShown.js";
import { privateEdit, privateElement, privateText } from "../src/autofill/privateBox.js";
import { reviewBoxes } from "../src/autofill/reviewSnap.js";
import { BY_YOU, pageAnswers } from "../src/autofill/applyPage.js";
import { stepBoxes } from "../src/autofill/stepSheet.js";
import { scrub, snapshotHtml, stillHoldsSsn } from "../src/autofill/recording.js";
import { MASKED, PRIVATE_SAY, SSN_SAY, answerRefusal, shownValue, typedRefusal } from "../src/autofill/shownValue.js";
import { stepReportBody } from "../src/background/stepReport.js";
import { maskedValue } from "../src/background/reviewLog.js";
import { guardFetch, guardStorage, purgeStorage, scrubBody } from "../src/background/ssnNet.js";

// Where Job Catcher may call fetch outside its background: nowhere.
const FETCH_OUTSIDE_BACKGROUND = [];

const HERE = dirname(fileURLToPath(import.meta.url));
const CASES = JSON.parse(readFileSync(join(HERE, "..", "..", "backend", "tests", "data", "ssn_cases.json"), "utf8"));
const PY = readFileSync(join(HERE, "..", "..", "backend", "app", "services", "ssn_guard.py"), "utf8");
const NINE = "123456789";
const cp = (n) => String.fromCodePoint(n);
const short = (v) => JSON.stringify(v).slice(0, 120);
const wrong = (rows, want) => rows.filter((r) => neverKeep(r[0], ...r[1]) !== want).map(short);

describe("by number", () => {
  it.each(["", "Number", "Other", "NSS", "Unique ID", "Applicant number", "Document Number"])("nine digits under %j are refused", (label) => {
    expect(isSsnValue(NINE, label)).toBe(true);
    expect(isSsnValue("123 456 789", label)).toBe(true);
    expect(neverKeep(NINE, label)).toBe(true);
  });
  it.each(CASES.unknown_box_yes)("%j: a box nobody knows never keeps it; a phone box does", (v) => {
    expect(isSsnValue(v)).toBe(true);
    expect(isSsnValue(v, "Additional information")).toBe(true);
    expect(isSsnValue(v, "Phone")).toBe(false);
  });
  it.each([
    [NINE, "Phone"],
    ["612 345 678", "Mobile number"],
    [NINE, "Employee ID"],
    [NINE, "Requisition number"],
    [NINE, "ZIP code"],
    ["97201-1234", ""],
    ["97201-1234", "Favourite number"],
    ["100000000", ""],
    ["$1,234,567.89", "Desired salary"],
    ["2026-12-24", ""],
    ["5035550199", ""],
  ])("%j under %j still saves", (v, label) => {
    expect(isSsnValue(v, label)).toBe(false);
    expect(neverKeep(v, label)).toBe(false);
  });
  it("a ZIP+4 is never let through under ID words", () => {
    expect(isSsnValue("12345-6789", "Social Security Number")).toBe(true);
    expect(isSsnValue("6789", "Last 4 of SSN")).toBe(true);
    expect(isSsnValue("12345-6789", "ZIP")).toBe(false);
  });
  it("what the HTML says a box is can only let nine digits be", () => {
    expect(isSsnValueOf(NINE, ["Number"], ["tel"])).toBe(false);
    expect(isSsnValueOf(NINE, [], ["postal code"])).toBe(false);
    expect(isSsnValueOf(NINE, ["SSN"], ["tel"])).toBe(true);
    expect(isSsnValueOf("123-45-6789", ["Phone"], ["tel"])).toBe(true);
  });
  it("pieces of one in a list or an object", () => {
    expect(isSsnValue(["123", "45", "6789"], "Favourite numbers")).toBe(true);
    expect(isSsnValue(["123-45", "-6789"])).toBe(true);
    expect(isSsnValue({ a: "123", b: "-45-6789" })).toBe(true);
    expect(isSsnValue({ ssn: NINE })).toBe(true);
    expect(isSsnValue(["SSN", NINE])).toBe(true);
    expect(isSsnValue(["503", "555", "0199"], "Phone")).toBe(false);
  });
  it("a number is read the way the app reads it", () => {
    expect(isSsnValue(123456789.0, "SSN")).toBe(true);
    expect(isSsnValue(123456789, "Number")).toBe(true);
    expect(isSsnValue(1234567890, "Number")).toBe(false);
  });
  it("every input the attackers tried and we closed", () => expect(wrong(CASES.attack_refused, true)).toEqual([]));
  it("the attackers' inputs still kept are exactly the listed ones", () => expect(wrong(CASES.attack_kept, false)).toEqual([]));
  it("normal answers still save", () => expect(wrong(CASES.must_save, false)).toEqual([]));
  it("false blocks left alone because loosening them opens a hole", () => expect(wrong(CASES.false_block_hole_closed, true)).toEqual([]));
  it("a huge text is scrubbed and never hangs", () => {
    const big = "lorem ipsum ".repeat(15000) + "my SSN is 123-45-6789 " + "dolor ".repeat(3000);
    expect(scrubSsn(big)).not.toContain("123-45-6789");
    expect(scrubOut("1".repeat(200000))).toBe("1".repeat(200000));
  });
});

describe("by name", () => {
  it.each(Object.keys(CASES.secret_words_yes))("the words for a secret in five languages: %s", (family) => {
    expect(CASES.secret_words_yes[family].filter((w) => !(asksForSecret(w) || namesASecret(w)))).toEqual([]);
  });
  it.each(CASES.secret_words_no)("%j is an ordinary question", (w) => {
    expect(asksForSecret(w)).toBe(false);
    expect(neverKeep("Yes", w)).toBe(false);
    expect(neverKeep("3", w)).toBe(false);
  });
  it.each([
    "S.S. #",
    "S.S. No.",
    "Soc.Sec.No.",
    "Social-Security",
    "SOCIALSECURITY",
    "S S N",
    "SSNs",
    cp(0xff33) + cp(0xff33) + cp(0xff2e),
    "S" + cp(0x200b) + "SN",
    "Social" + cp(0xad) + "Security",
    "Social Secuirty Number",
    "Socail Security",
    "Social Securtiy",
    "Número de la Seguridad Social",
    "Numéro de sécurité sociale",
    "Número de Segurança Social",
    "Sozialversicherungsnummer",
    "SV-Nummer",
    "Steuer-ID",
    "NSS",
    "NISS",
    "NAS",
    "social-security-number",
    "Last 4",
    "Last four digits",
    "Last 4 of SS",
    "Verification digits",
    "4 derniers chiffres du NAS",
    "Passport number",
    "Alien Registration Number",
    "USCIS number",
  ])("%j is an ID box", (label) => {
    expect(idBoxWords(label)).toBe(true);
    expect(neverKeep("6789", label)).toBe(true);
  });
  it.each(["ssn", "ssn3", "ssn_4", "applicantssn", "ssnlast4", "social_security_number", "socialSecurityNumber", "SSNumber", "taxid", "tax_id", "taxId", "national_id", "nationalId", "govId", "tin", "itin", "nino", "cpf", "passportNumber", "routingNumber", "accountNumber", "iban", "ccNumber", "password2", "confirm_password", "cardNumber"])(
    "a box named %s asks for a secret",
    (name) => expect(namesASecret(name)).toBe(true),
  );
  it.each(["businessName", "className", "first_name", "id", "field_17", "id_zip", "phone", "address_line2", "city", "session"])("a box named %s is ordinary", (name) => {
    expect(namesASecret(name)).toBe(false);
    expect(idNameWords(name)).toBe(false);
  });
  it("a password asked in a long sentence is still a password", () => {
    expect(secretKind("Choose a password to protect your saved application and return later")).toBe("password");
    expect(secretKind("What is your PIN?")).toBe("private");
    expect(secretKind("Contraseña")).toBe("password");
  });
  it("Spanish sin is not Canada's number", () => {
    expect(asksForSecret("Sin experiencia")).toBe(false);
    expect(asksForSecret("SIN")).toBe(true);
    expect(asksForSecret("SIN number")).toBe(true);
  });
  it("the one check reads every word given", () => {
    expect(neverKeep("hello", "Number", "social_security_number")).toBe(true);
    expect(neverKeep("hello", "Is 123-45-6789 your correct number?")).toBe(true);
    expect(neverKeep("hello", "Number", "field_17")).toBe(false);
  });
});

describe("text that mentions one", () => {
  it("the scrubs give what the app gives", () => {
    expect(CASES.scrub_both.filter(([t, kept, out]) => scrubSsn(t) !== kept || scrubOut(t) !== out).map(short)).toEqual([]);
  });
  it.each(["my number is 123456789", "It's 123456789.", "Your number 123456789 was saved", "Identification Number: 123456789"])("%j: what goes out loses nine digits standing alone", (t) => {
    expect(scrubOut(t)).not.toContain(NINE);
  });
  it.each(["call 612345678 tomorrow", "phone: 612345678", "Requisition 123456789", "order #123456789 shipped", "https://x.example/u/123456789", "id=123456789", "Processed 250000000 rows", "### 2026 goals", "Card ending *****1234", "97201-1234", "503-555-0199"])(
    "%j: what goes out keeps phones, links and order numbers",
    (t) => expect(scrubOut(t)).toBe(t),
  );
  it.each(CASES.deep_out)("%j is read with the label beside it", (value, want) => {
    expect(scrubDeep(value, REMOVED, 0, true)).toEqual(want);
  });
  it("the deep scrub reads its keys and goes to any depth", () => {
    expect(scrubDeep({ q: "National ID", a: NINE })).toEqual({ q: "National ID", a: REMOVED });
    expect(scrubDeep({ ssn: 123456789 })).toEqual({ ssn: REMOVED });
    const phone = { q: "Phone", a: "612345678" };
    expect(scrubDeep(phone)).toBe(phone); // the same object when nothing changed
    let deep = "123-45-6789";
    for (let i = 0; i < 60; i++) deep = { x: [deep] };
    expect(JSON.stringify(scrubDeep(deep))).not.toContain("123-45-6789");
    expect(holdsSsn(deep)).toBe(true);
  });
  it.each(CASES.html_out)("a saved page %j has no number in it", (page, want) => {
    expect(scrubHtml(page)).toBe(want);
    expect(scrubHtml(page)).not.toContain(NINE);
  });
});

describe("the two copies of the rule read characters the same way", () => {
  it("every digit script is folded, and the list is the app's", () => {
    const py = PY.slice(PY.indexOf("DIGIT_ZEROS: tuple"), PY.indexOf(")  # fmt: skip"))
      .match(/0x[0-9A-Fa-f]+/g)
      .map((h) => parseInt(h, 16));
    expect(DIGIT_ZEROS).toEqual(py);
    for (const zero of DIGIT_ZEROS) {
      const d = Array.from({ length: 10 }, (_, i) => cp(zero + i));
      expect(hasSsnShape(`${d[1]}${d[2]}${d[3]}-${d[4]}${d[5]}-${d[6]}${d[7]}${d[8]}${d[9]}`), zero.toString(16)).toBe(true);
    }
  });
  it("characters that cannot be seen never hide one", () => {
    for (const n of [0x200e, 0x200f, 0x202a, 0x2066, 0x2061, 0x034f, 0x061c, 0x180e, 0xfe0f, 0x00ad, 0x7f, 0x0301]) {
      expect(hasSsnShape(`12${cp(n)}3-45-6789`), n.toString(16)).toBe(true);
      expect(hasSsnShape(`123${cp(n)}-45-6789`), n.toString(16)).toBe(true);
    }
    for (const n of [0x1f, 0x85, 0x0b]) expect(isSsnValue(`123${cp(n)}45${cp(n)}6789`), n.toString(16)).toBe(true);
  });
});

// ── On a real page: every reader, every way out ────────────────────────────
const SITE = "careers.example";
const VALUES = profileValues({ first_name: "Wren", last_name: "Calloway", phone: "555-010-4477" }, "wren@example.com");
const ORDINARY = "Do you have experience with password resets?";
const holds = (blob, values) => values.filter((v) => JSON.stringify(blob ?? "").includes(v));

function pageOf(c) {
  const w = new Window({ url: `https://${SITE}/apply` });
  const doc = w.document;
  doc.body.innerHTML = `<form>${c.html}<label for="zz">${ORDINARY}</label><input id="zz"></form>`;
  return doc;
}
const typeIn = (doc, c) => {
  for (const [id, v] of Object.entries(c.values)) doc.getElementById(id).value = v;
  doc.getElementById("zz").value = "Yes";
};

describe("a box that only its name, its group or its neighbours call a secret", () => {
  it.each(CASES.pages.map((c) => [c.name, c]))("%s: never learned", async (_name, c) => {
    const doc = pageOf(c);
    const sent = [];
    const s = createSession({ doc, send: async (m) => (sent.push(m), { ok: true }), visible: () => true });
    await s.fillKnown({ values: VALUES, answers: [], taught: [] });
    typeIn(doc, c);
    const typed = s.typedAnswers();
    const values = Object.values(c.values);
    expect(holds(typed, values)).toEqual([]);
    expect(holds(sent, values)).toEqual([]);
    expect(typed.map((a) => a.answer)).toContain("Yes"); // the ordinary box beside it still is
  });

  it.each(CASES.pages.map((c) => [c.name, c]))("%s: not in a photo, a review, a saved page, the live view or a step report", (_name, c) => {
    const doc = pageOf(c);
    typeIn(doc, c);
    const values = Object.values(c.values);
    const fields = collectFields(doc);
    const boxes = Object.keys(c.values).map((id) => doc.getElementById(id));
    // The photo: every such box is hidden first.
    const hidden = privateBoxes(fields, doc, questionFor);
    expect(boxes.filter((el) => !hidden.includes(el) && el.getAttribute("type") !== "password")).toEqual([]);
    // The review list.
    const review = reviewBoxes(fields, { read: (f) => String(f.el?.value ?? ""), filledEntry: () => null, secret: (f) => !!secretField(f), sensitive: () => false });
    expect(holds(review, values)).toEqual([]);
    // The saved page (as recorded, before any later scrub).
    expect(holds(snapshotHtml(doc, { questionOf: (el) => questionFor(el) }), values)).toEqual([]);
    // Apply with Claude's live view, and Apply for me's step report.
    const live = pageAnswers(fields, (f) => String(f.el?.value ?? ""));
    expect(holds(live, values)).toEqual([]);
    const report = stepReportBody({ url: `https://${SITE}/apply`, frames: [{ boxes: stepBoxes(fields, (f) => String(f.el?.value ?? "")) }] });
    expect(holds(report, values)).toEqual([]);
    // The typed-box memory.
    for (const el of boxes) expect(!!privateElement(el, questionFor) || el.getAttribute("type") === "password").toBe(true);
  });

  it("an ordinary box beside them is none of that", () => {
    const doc = pageOf({ html: `<label for="a">Mobile</label><input id="a" type="tel"><label for="b">ZIP code</label><input id="b"><label for="c">Employee ID</label><input id="c">` });
    doc.getElementById("a").value = "612345678";
    doc.getElementById("b").value = "97201-1234";
    doc.getElementById("c").value = "123456789";
    const fields = collectFields(doc);
    expect(fields.filter((f) => secretField(f))).toEqual([]);
    expect(privateBoxes(fields, doc, questionFor)).toEqual([]);
    expect(snapshotHtml(doc, { questionOf: (el) => questionFor(el) })).toContain("612345678");
  });

  it("a box under a Security question heading is private, whatever it asks", () => {
    const doc = pageOf({ html: `<fieldset><legend>Security question</legend><label for="a">What was the name of your first pet?</label><input id="a"></fieldset>` });
    doc.getElementById("a").value = "Biscuit-fake";
    expect(collectFields(doc).filter((f) => f.el.id === "a").map((f) => secretField(f))).toEqual(["private"]);
  });

  it("a photo hides a number the page itself prints, and a box in an open shadow root", () => {
    const doc = pageOf({ html: `<dl><dt>Social Security Number</dt><dd id="p">123-45-6789</dd><dt>SSN</dt><dd id="q">123456789</dd><dt>Phone</dt><dd id="r">503-555-0199</dd></dl><div id="host"></div><div id="e" contenteditable="plaintext-only">123-45-6789</div>` });
    const root = doc.getElementById("host").attachShadow({ mode: "open" });
    root.innerHTML = `<input id="s" readonly value="123-45-6789">`;
    const hidden = privateBoxes(collectFields(doc), doc, questionFor);
    for (const id of ["p", "q", "e"]) expect(hidden.includes(doc.getElementById(id)), id).toBe(true);
    expect(hidden.includes(root.getElementById("s"))).toBe(true);
    expect(hidden.includes(doc.getElementById("r"))).toBe(false);
    expect(privateText(doc).includes(doc.getElementById("r"))).toBe(false);
  });

  it("a saved page: hidden boxes, review text, split text and encoded forms are scrubbed before it is packed", () => {
    const doc = pageOf({
      html:
        `<input type="hidden" name="applicant[ssn]" id="field_42" value="123456789"><input type="hidden" name="ssn_raw" value="123456789"><input type="hidden" name="job_id" value="987654321">` +
        `<dt class="css-1q2w3e">Social Security Number</dt><dd class="css-9z8y7x">123456789</dd><span>123</span>-<span>45</span>-<span>6789</span>` +
        `<label for="t">Notes</label><textarea id="t"></textarea><label for="n">SS</label><input id="n">`,
    });
    doc.getElementById("t").value = "my SSN is 123 456 789";
    doc.getElementById("n").value = "123456789";
    const html = snapshotHtml(doc, { questionOf: (el) => questionFor(el) });
    const { recording } = scrub({ kind: "job_catcher_recording", url: "https://careers.example/apply", frames: [{ frameId: 0, html, boxes: [{ label: "Number", value: "123456789" }, { label: "Phone", value: "612345678" }] }] }, []);
    const text = JSON.stringify(recording);
    expect(text).not.toContain("123456789");
    expect(text).not.toContain("6789");
    expect(text).toContain("612345678"); // and a phone
    expect(stillHoldsSsn(recording)).toBe(false);
    expect(stillHoldsSsn({ frames: [{ html: "<p>SSN 123-45-6789</p>" }] })).toBe(true);
  });
});

describe("the panel's own typing: never written to the page, never kept", () => {
  it("a number typed in What goes here? is not written into the box", async () => {
    const doc = pageOf({ html: `<label for="a">Favourite number</label><input id="a"><label for="b">Applicant number</label><input id="b">` });
    const s = createSession({ doc, send: async () => ({ ok: true }), visible: () => true });
    await s.fillKnown({ values: VALUES, answers: [], taught: [] });
    for (const f of s.scan().filter((x) => ["a", "b"].includes(x.el.id))) {
      const res = await s.fillPicked(f, ["123-45-6789"], "learned");
      expect(res).toMatchObject({ ok: false, reason: "secret" });
      expect((await s.fillPicked(f, ["123456789"], "learned")).ok).toBe(false);
      expect(f.el.value).toBe("");
    }
  });
});

describe("the nets under every path", () => {
  const send = (body) => scrubBody(JSON.stringify(body));
  it.each([
    [{ question: "National ID", value: "123456789" }],
    [{ fingerprint: { label: "SSN" }, answer: "123456789", site: "x.example" }],
    [{ fingerprint: { label: "", name: "ssn" }, answer: "6789", site: "x.example" }],
    [{ boxes: [{ q: "National ID", a: "123456789" }] }],
    [{ boxes: [{ q: "Applicant number", a: "123456789" }] }],
    [{ boxes: [{ q: "Favourite number", a: "123-45-6789" }] }],
    [{ boxes: [{ q: "Routing Number", a: "000123456" }] }],
    [{ answers: [{ question_text: "Number", question_key: "number", answer: "123456789" }] }],
    [{ answers: [{ question_text: "Last 4", question_key: "last 4", answer: "6789" }] }],
    [{ context: { fields: [{ name: "ssn", val: "123456789" }] } }],
    [{ ssn: 123456789 }],
    [{ question_text: "SSN", answer: 123456789.0 }],
    [{ note: "my number is 123456789" }],
    [{ a: { b: { c: { d: { e: { f: { g: { h: { i: { j: { k: { l: { m: { n: "123-45-6789" } } } } } } } } } } } } } }],
  ])("%j never leaves with its number", (body) => {
    const out = send(body);
    expect(out).not.toContain("123456789");
    expect(out).not.toContain("123-45-6789");
    expect(out).not.toContain("000123456");
    expect(/"(a|answer|val)":\s*"6789"/.test(out)).toBe(false);
  });
  it("ordinary bodies are sent exactly as they were", () => {
    for (const body of [
      { answers: [{ question_text: "Phone", question_key: "phone", answer: "612345678" }] },
      { boxes: [{ q: "ZIP code", a: "97201-1234" }, { q: "Employee ID", a: "123456789" }] },
      { id: "123456789", job_id: 123456789, url: "https://x.example/u/123456789" },
      { profile: { phone: "612345678", postal_code: "972011234" } },
      { text: "Call 503-555-0199 about order #123456789" },
    ]) {
      const text = JSON.stringify(body);
      expect(scrubBody(text)).toBe(text);
    }
  });
  it("a text body, a form, an address: all read; bytes go only where their sender checks them", async () => {
    const calls = [];
    const scope = { fetch: async (input, init) => (calls.push([typeof input === "string" ? input : input.url, init]), { ok: true }), Request: globalThis.Request };
    guardFetch(scope, "https://api.example");
    await scope.fetch("https://api.example/v1/x", { method: "POST", body: "social_security_number=123456789" });
    await scope.fetch("https://api.example/v1/jobs/search?q=123%2D45%2D6789", { method: "GET" });
    await scope.fetch("https://api.example/v1/x", { method: "POST", body: new URLSearchParams({ ssn: "123-45-6789", city: "Bend" }) });
    const form = new FormData();
    form.append("ssn", "6789");
    form.append("note", "it is 123-45-6789");
    form.append("city", "Bend");
    await scope.fetch("https://api.example/v1/x", { method: "POST", body: form });
    const text = JSON.stringify(calls.map(([u, i]) => [u, typeof i?.body === "string" ? i.body : i?.body instanceof FormData ? [...i.body.entries()] : null]));
    expect(text).not.toContain("123456789");
    expect(text).not.toContain("6789");
    expect(text).not.toContain("123%2D45");
    expect(text).toContain("Bend");
    // Bytes: a saved page and a photo go; anything else is refused.
    const bytes = new Uint8Array([1, 2, 3]);
    await expect(scope.fetch("https://api.example/v1/custom", { method: "POST", body: bytes })).rejects.toThrow(/could not be checked/);
    await expect(scope.fetch("https://api.example/v1/recordings", { method: "POST", body: bytes })).resolves.toEqual({ ok: true });
    await expect(scope.fetch("https://api.example/v1/apply/requests/r1/photo?part=0", { method: "POST", body: new Blob(["x"]) })).resolves.toEqual({ ok: true });
    await expect(scope.fetch("https://api.example/v1/admin/bugs/b1/shots", { method: "POST", body: new Blob(["x"]) })).resolves.toEqual({ ok: true });
    // Another host is never touched.
    await expect(scope.fetch("https://other.example/x", { method: "POST", body: bytes })).resolves.toEqual({ ok: true });
  });
  it("storage: what the start-up scrub used to leave, and every write from now on", async () => {
    const store = {
      je_answers: [{ question_text: "Number", question_key: "number", answer: "123456789" }, { question_text: "Phone", question_key: "phone", answer: "612345678" }],
      je_queue: [{ question_text: "Notes", question_key: "notes", answer: "SSN 123 456 789" }],
      je_review: { rows: [{ field: { label: "Number" }, value: "123456789" }, { label: "SSN", shown_value: "•••••6789" }, { question: "Identification Number", shown_value: "123456789" }] },
      je_focus: { field: { label: "Number" }, value: "123456789" },
      "je_edits:7": { site: "x.example", edits: { "form>input": "my number is 123456789", "form>b": "Bend" } },
      je_link: "https://x.example/?social_security_number=123456789",
    };
    const area = {
      get: async () => structuredClone(store),
      set: async (items) => Object.assign(store, items),
      remove: async (keys) => keys.forEach((k) => delete store[k]),
    };
    expect(await purgeStorage(area)).toBeGreaterThan(0);
    const left = JSON.stringify(store);
    expect(left).not.toContain("123456789");
    expect(left).not.toContain("6789");
    expect(left).not.toContain("123 456 789");
    expect(left).toContain("612345678");
    expect(left).toContain("Bend");
    guardStorage(area);
    await area.set({ je_answers: [{ question_text: "Number", question_key: "number", answer: "123456789" }, { question_text: "City", question_key: "city", answer: "Bend" }], lucky: "123-45-6789", je_session_token: "123456789" });
    expect(store.je_answers).toEqual([{ question_text: "City", question_key: "city", answer: "Bend" }]);
    expect(store.lucky).toBeUndefined();
    expect(store.je_session_token).toBe("123456789"); // sign-in state is never read as an answer
  });
  it("the background checks again whatever the page's reader said", () => {
    expect(maskedValue({ question: "Favourite number", value: "123-45-6789" })).not.toContain("6789");
    expect(maskedValue({ question: "Identification Number", value: "123456789" })).not.toContain("123456789");
    expect(maskedValue({ question: "Phone", value: "612345678" })).toBe("612345678");
    const report = stepReportBody({ url: "https://x.example", frames: [{ boxes: [{ q: "Favourite number", a: "123-45-6789" }, { q: "Applicant number", a: "123456789" }, { q: "City", a: "Bend" }] }] });
    expect(JSON.stringify(report)).not.toContain("6789");
    expect(JSON.stringify(report)).toContain("Bend");
  });
});

describe("no way out that nobody checks", () => {
  const SRC = join(HERE, "..", "src");
  const PANEL = join(HERE, "..", "panel", "src");
  const files = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : /\.(js|jsx|ts|tsx)$/.test(d.name) ? [join(dir, d.name)] : []));
  const code = (f) =>
    readFileSync(f, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
  it("Job Catcher talks to the app with fetch from its background only", () => {
    const all = [...files(SRC), ...files(PANEL)];
    const other = all.filter((f) => /\bXMLHttpRequest\b|\bnew WebSocket\b|\bsendBeacon\b|\bnew EventSource\b/.test(code(f)));
    expect(other.map((f) => f.slice(SRC.length - 3))).toEqual([]);
    const outside = files(SRC)
      .filter((f) => !/[\\/]src[\\/]background([\\/]|\.entry\.js$)/.test(f))
      .filter((f) => /(?<![.\w])fetch\(/.test(code(f)));
    expect(outside.map((f) => f.slice(SRC.length + 1).replace(/\\/g, "/"))).toEqual(FETCH_OUTSIDE_BACKGROUND);
    expect(files(PANEL).filter((f) => /(?<![.\w])fetch\(/.test(code(f)))).toEqual([]);
  });
  it("the panel masks every value it draws", () => {
    expect(shownValue("123-45-6789")).toBe(MASKED);
    expect(shownValue("123456789", "Number")).toBe(MASKED);
    expect(shownValue("hunter2-fake", "Password")).toBe(MASKED);
    expect(shownValue("612345678", "Phone")).toBe("612345678");
    expect(shownValue("Bend", "City")).toBe("Bend");
    expect(typedRefusal("123-45-6789")).toMatch(/Social Security number/);
    expect(typedRefusal("123456789", "Applicant number")).toMatch(/never keeps or fills/);
    expect(typedRefusal("612345678", "Phone")).toBe("");
  });
});

// ── Second round: only a box's OWN words can let nine digits be ────────────
describe("only what is asked for lets nine digits be", () => {
  it.each(["Employee ID", "Order number", "Requisition #", "What is your employee ID?", "Phone", "Telefonnummer", "ZIP", "Desired salary"])("%j may hold nine digits", (label) => {
    expect(nineOkWords(label)).toBe(true);
    expect(neverKeep(NINE, label)).toBe(false);
  });
  it.each([
    "Number (for payroll)",
    "Number required for this job",
    "Background check: number for this job",
    "Phone (or Social)",
    "Enter the 9 digit number for this application",
    "Employee tax number",
    "Federal employee number",
    "Number we need to pay you",
    "Job",
    "Application",
  ])("%j: an ordinary word in passing says nothing", (label) => {
    expect(nineOkWords(label)).toBe(false);
    expect(neverKeep(NINE, label)).toBe(true);
  });
  it("a name, an id, a section or a type can only ever refuse", () => {
    // A whole phone or ZIP word in a name is the one thing a name may say.
    expect(isSsnValueOf(NINE, ["Number"], null, { names: ["home_phone"] })).toBe(false);
    expect(isSsnValueOf(NINE, ["Number"], null, { names: ["postal-code"] })).toBe(false);
    for (const name of ["job_application[answers_attributes][0][text_value]", "emp_field", "application-field", "customer_field", "form-part-b", "payroll_ref", "telemetry"]) {
      expect(isSsnValueOf(NINE, ["Number"], null, { names: [name] }), name).toBe(true);
      expect(neverKeepIn(NINE, { words: ["Number"], names: [name] }), name).toBe(true);
    }
    for (const section of ["Application questions", "Employee information", "Phone"]) expect(isSsnValueOf(NINE, ["Number"], null, { around: [section] }), section).toBe(true);
    expect(neverKeepIn("6789", { words: ["Serial"], around: ["Social Security Number"] })).toBe(true);
    expect(neverKeepIn("Wren", { words: ["First name"], around: ["Tax information (SSN)"] })).toBe(false);
    expect(isSsnValueOf(NINE, ["Phone"], null, { names: ["ssn"] })).toBe(true);
  });
  it.each(CASES.taught_refused)("a taught box %j with %j is refused by every word it sends", (fingerprint, answer) => {
    expect(secretAnswer({ fingerprint, answer })).toBe(true);
    // The fetch net: the answer never leaves.
    const out = scrubBody(JSON.stringify({ site: "x.example", fingerprint, answer }));
    expect(JSON.parse(out).answer).not.toBe(answer);
    const list = JSON.parse(scrubBody(JSON.stringify({ taught: [{ site: "x.example", fingerprint, answer }] })));
    expect(list.taught).toEqual([]);
  });
  it.each(CASES.taught_saved)("an ordinary taught box %j with %j still saves", (fingerprint, answer) => {
    expect(secretAnswer({ fingerprint, answer })).toBe(false);
    const body = JSON.stringify({ site: "x.example", fingerprint, answer });
    expect(scrubBody(body)).toBe(body);
  });
  it.each(CASES.pages_ok.map((c) => [c.name, c]))("%s: an ordinary box stays ordinary", async (_name, c) => {
    const doc = pageOf(c);
    const s = createSession({ doc, send: async () => ({ ok: true }), visible: () => true });
    await s.fillKnown({ values: VALUES, answers: [], taught: [] });
    typeIn(doc, c);
    const fields = collectFields(doc);
    const boxes = Object.keys(c.values).map((id) => doc.getElementById(id));
    expect(fields.filter((f) => boxes.includes(f.el) && secretField(f))).toEqual([]);
    expect(privateBoxes(fields, doc, questionFor).filter((el) => boxes.includes(el))).toEqual([]);
    if (c.learned !== false) expect(holds(s.typedAnswers(), Object.values(c.values))).toEqual(Object.values(c.values));
  });
});

describe("Job Catcher's own storage: its ids are never read as answers", () => {
  const areaOf = (store = {}) => ({
    store,
    get: async () => structuredClone(store),
    set: async (items) => void Object.assign(store, structuredClone(items)),
    remove: async (keys) => [].concat(keys).forEach((k) => delete store[k]),
  });
  // Chrome starts its tab ids at a random number up to about two billion:
  // on many browsers every tab id is nine digits long.
  const OWN = {
    "je_app_tab:run1": { tabId: 795083279, url: "https://jobs.example/acme/1/apply", job: "job-1", app: { id: "a1" }, lastId: "a1", linked: true },
    je_fill_queue: [{ id: "rec-1", tabId: 795083279, windowId: 795083270, seq: 0 }],
    je_job: { id: "a1", external_id: "123456789", listing: 987654321, count: 123456789 },
    je_last_tab: 795083279,
  };
  it("a write keeps a nine-digit tab id, window id, count and the app's own id", async () => {
    const area = areaOf();
    guardStorage(area);
    await area.set(structuredClone(OWN));
    expect(area.store).toEqual(OWN);
  });
  it("the start-up check keeps them too", async () => {
    const area = areaOf(structuredClone(OWN));
    expect(await purgeStorage(area)).toBe(0);
    expect(area.store).toEqual(OWN);
  });
  it("an answer is still dropped, labelled or not", async () => {
    const area = areaOf();
    guardStorage(area);
    await area.set({
      je_answers: [{ question_text: "Number", answer: "123456789" }, { question_text: "Number", answer: 123456789 }, { question_text: "City", answer: "Bend" }],
      je_focus: { field: { label: "Number" }, value: "123456789", tabId: 795083279 },
      je_pick: { value: "123456789" },
      je_misc: { lastTyped: "123456789" },
      je_typed: "123456789",
      je_id: { ssn: 123456789, tax_id: "6789" },
    });
    expect(area.store.je_answers).toEqual([{ question_text: "City", answer: "Bend" }]);
    expect(area.store.je_focus).toEqual({ field: { label: "Number" }, tabId: 795083279 });
    expect(area.store.je_pick).toEqual({});
    expect(area.store.je_misc).toEqual({});
    expect(area.store.je_typed).toBeUndefined();
    expect(area.store.je_id).toEqual({});
  });
});

// ── Claims that had no test of their own (second round) ────────────────────
describe("three claims, each with its proof", () => {
  it("Apply's live view says a typed birth date or private number is there, and never reads it out", () => {
    const doc = pageOf({ html: `<label for="a">Date of birth</label><input id="a"><label for="b">City</label><input id="b"><label for="c">Birthday</label><input id="c" autocomplete="bday">` });
    doc.getElementById("a").value = "01/02/1990";
    doc.getElementById("b").value = "Bend";
    doc.getElementById("c").value = "1990-01-02";
    const fields = collectFields(doc);
    const live = pageAnswers(fields, (f) => String(f.el?.value ?? ""));
    const said = Object.fromEntries(live.map((r) => [r.q, r.a]));
    expect(BY_YOU).toBe("(filled in by you)");
    expect(said["Date of birth"]).toBe(BY_YOU);
    expect(said["Birthday"]).toBe(BY_YOU);
    expect(said["City"]).toBe("Bend");
    expect(JSON.stringify(live)).not.toContain("1990");
    // What Job Catcher itself put there is its own answer: read out as before.
    const byUs = new Set(fields.filter((f) => f.el.id === "b").map((f) => f.id));
    expect(pageAnswers(fields, (f) => String(f.el?.value ?? ""), byUs).find((r) => r.q === "City")).toEqual({ q: "City", a: "Bend", by: "job_catcher" });
  });

  it("the typed-box memory never keeps a password box, a private box or nine digits", () => {
    const doc = pageOf({
      html: `<label for="a">Favourite word</label><input id="a" type="password"><label for="b">Passport number</label><input id="b"><label for="c">Number</label><input id="c"><label for="d">City</label><input id="d"><label for="e">Phone</label><input id="e">`,
    });
    const el = (id) => doc.getElementById(id);
    expect(privateEdit(el("a"), "anything", questionFor)).toBe(true); // a password box, whatever it is called
    expect(privateEdit(el("b"), "X1234567", questionFor)).toBe(true);
    expect(privateEdit(el("c"), NINE, questionFor)).toBe(true);
    expect(privateEdit(el("c"), "42", questionFor)).toBe(false);
    expect(privateEdit(el("d"), "Bend", questionFor)).toBe(false);
    expect(privateEdit(el("e"), "612345678", questionFor)).toBe(false);
    // A box that cannot be read is never remembered.
    expect(privateEdit({ getAttribute: () => "text", get tagName() { throw new Error("gone"); } }, "x", questionFor)).toBe(true);
  });

  it("Save for next time and an edit of a saved answer refuse a secret, each in its own plain words", () => {
    expect(answerRefusal({ question_key: "number", question_text: "Number", answer: NINE })).toBe(SSN_SAY);
    expect(answerRefusal({ question_key: "favourite", question_text: "Favourite number", answer: "123-45-6789" })).toBe(SSN_SAY);
    expect(answerRefusal({ question_key: "password", question_text: "Password", answer: "hunter2-fake" })).toBe(PRIVATE_SAY);
    expect(answerRefusal({ question_key: "x.example|passport number", question_text: "", answer: "X1234567" })).toBe(PRIVATE_SAY);
    expect(answerRefusal({ question_key: "city", question_text: "City", answer: "Bend" })).toBe("");
    expect(answerRefusal({ question_key: "phone", question_text: "Phone", answer: "612345678" })).toBe("");
    expect(PRIVATE_SAY).not.toMatch(/Social Security/);
    // The same two lines for what is typed in the panel.
    expect(typedRefusal(NINE, "Number")).toBe(SSN_SAY);
    expect(typedRefusal("hunter2-fake", "Password")).toBe(PRIVATE_SAY);
    expect(typedRefusal("Bend", "City")).toBe("");
    // The background uses exactly this check on both paths.
    const bg = readFileSync(join(HERE, "..", "src", "background.entry.js"), "utf8");
    expect(bg.match(/answerRefusal\(/g)?.length).toBe(2);
  });

  it("with no question at all the panel draws nine digits as dots", () => {
    expect(shownValue(NINE)).toBe(MASKED);
    expect(shownValue("5035550199")).toBe("5035550199");
    expect(shownValue("612345678", "Phone")).toBe("612345678");
  });
});
