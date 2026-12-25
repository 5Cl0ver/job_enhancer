// Spec 093: the rule, hardened ("never again, by name, by number, by
// anything"). Every input the attackers tried is in the shared cases file
// (backend/tests/data/ssn_cases.json), with the verdict the app's copy of
// the rule gives too (backend/tests/test_ssn_guard_093.py). Only made-up
// numbers (123-45-6789, 900-12-4471).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DIGIT_ZEROS, REMOVED, hasSsnShape, holdsSsn, idBoxWords, idNameWords, isSsnValue, isSsnValueOf, scrubDeep, scrubHtml, scrubOut, scrubSsn } from "../src/autofill/classify/ssn.js";
import { asksForSecret, namesASecret, neverKeep, secretKind } from "../src/autofill/classify/secrets.js";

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
