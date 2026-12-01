/**
 * The Ask bar's grammar and resolver (spec 048 B): many phrasings over
 * invented jobs, bots, résumé types and places. No AI, no server.
 */
import { describe, expect, it } from "vitest";
import {
  changesData,
  chipParts,
  closeness,
  commandKey,
  jobName,
  parse,
  phrase,
  routeFor,
  starters,
  suggest,
  tagTwins,
  type AskData,
  type AskJob,
  type Command,
} from "@/lib/ask";
import { answeredElsewhere, asQuestion, timeLeft, trayCards } from "@/lib/confirmTray";

const job = (id: string, title: string, company: string, extra: Partial<AskJob> = {}): AskJob => ({
  savedJobId: `s-${id}`,
  listingId: `l-${id}`,
  title,
  company,
  applied: false,
  canApply: true,
  ...extra,
});

const ACME = job("1", "Help Desk Analyst", "Acme Widgets");
const NORTH = job("2", "Support Analyst", "Northwind Labs");
const BRAMBLE = job("3", "IT Technician", "Bramblewood Health", { applied: true });
const EMAIL = job("4", "Field Engineer", "Quillfeather Co", { canApply: false });
const NORTH2 = job("5", "Support Analyst II", "Northwind Labs");

const DATA: AskData = {
  jobs: [ACME, NORTH, BRAMBLE, EMAIL],
  bots: [
    { id: "b1", name: "Morning IT", working: false, runId: null },
    { id: "b2", name: "Remote Support", working: true, runId: "r9" },
  ],
  tracks: ["IT Support", "Help Desk"],
  places: ["Springfield, IL", "Shelbyville, IL"],
  currentListingId: null,
};

function cmd(text: string, data: AskData = DATA): Command | undefined {
  return parse(text, data).command;
}

describe("questions and lists", () => {
  it.each([
    "what needs me?",
    "What needs me",
    "whats waiting for me",
    "what's waiting on me?",
    "what do I need to do",
    "todo",
    "anything need me? needs me",
  ])("%s → what needs me", (t) => {
    expect(cmd(t)?.kind).toBe("needs_me");
  });

  it.each(["how did my bots do?", "How are my bots doing", "how did the bots do today", "bots summary"])(
    "%s → how did my bots do",
    (t) => expect(cmd(t)?.kind).toBe("bots_report"),
  );

  it.each([
    "show my applied jobs",
    "Show me my applied jobs",
    "applied jobs",
    "my applied",
    "what did I apply to?",
    "which jobs have I applied to",
    "list applied",
  ])("%s → show applied", (t) => expect(cmd(t)?.kind).toBe("show_applied"));
});

describe("find", () => {
  it("title and place", () => {
    expect(cmd("find help desk near Springfield, IL")).toEqual({
      kind: "find",
      title: "help desk",
      place: "Springfield, IL",
    });
  });
  it("drops 'jobs' and 'me', and 'near me' is home", () => {
    expect(cmd("find me IT support jobs near me")).toEqual({
      kind: "find",
      title: "IT support",
      place: "Springfield, IL",
    });
  });
  it("in / around work too, and no place is fine", () => {
    expect(cmd("search for data entry in Shelbyville")).toMatchObject({ title: "data entry", place: "Shelbyville" });
    expect(cmd("look for nurse around Ogdenville")).toMatchObject({ title: "nurse", place: "Ogdenville" });
    expect(cmd("find warehouse jobs")).toEqual({ kind: "find", title: "warehouse", place: null });
  });
  it("find with nothing asks what, offering résumé types", () => {
    const got = parse("find", DATA);
    expect(got.command).toBeUndefined();
    expect(got.message).toBe("Find what?");
    expect(got.choices.map(phrase)).toContain("find IT Support near Springfield, IL");
  });
  it("opens Find → Job boards pre-filled", () => {
    expect(routeFor({ kind: "find", title: "help desk", place: "Springfield, IL" })).toBe(
      "/find/boards?q=help+desk&location=Springfield%2C+IL",
    );
  });
});

describe("bots", () => {
  it.each(["run my Morning IT", "run morning it", "Run my morning IT bot now", "start Morning"])(
    "%s → run Morning IT",
    (t) => expect(cmd(t)).toEqual({ kind: "run_bot", bot: DATA.bots[0] }),
  );
  it("run my bot with two bots asks which", () => {
    const got = parse("run my bot", DATA);
    expect(got.message).toBe("Which bot?");
    expect(got.choices).toHaveLength(2);
  });
  it("run my bot with one bot just picks it", () => {
    expect(cmd("run my bot", { ...DATA, bots: [DATA.bots[0]] })?.kind).toBe("run_bot");
  });
  it("stop picks the running one", () => {
    expect(cmd("stop my bot")).toEqual({ kind: "stop_bot", bot: DATA.bots[1] });
    expect(cmd("stop remote support")).toEqual({ kind: "stop_bot", bot: DATA.bots[1] });
    expect(cmd("pause remote")).toMatchObject({ kind: "stop_bot" });
  });
  it("stop with nothing running says so", () => {
    const got = parse("stop morning it", { ...DATA, bots: [DATA.bots[0]] });
    expect(got.command).toBeUndefined();
    expect(got.message).toBe("None of your bots is running now.");
  });
  it("no bots yet", () => {
    expect(parse("run my bot", { ...DATA, bots: [] }).message).toBe("You have no bots yet.");
  });
  it("an unknown bot name offers the bots", () => {
    const got = parse("run Zebra Hunter", DATA);
    expect(got.message).toMatch(/No bot called/);
    expect(got.choices.length).toBeGreaterThan(0);
  });
});

describe("jobs", () => {
  it.each([
    "apply to the Acme job",
    "apply to acme",
    "Apply for Help Desk Analyst",
    "apply to help desk at acme for me",
    "apply for me to acme widgets",
    "apply at Acme",
  ])("%s → apply to Acme", (t) => expect(cmd(t)).toEqual({ kind: "apply", job: ACME }));

  it.each([
    ["build my résumé for Acme", "build_resume"],
    ["build my resume for the acme job", "build_resume"],
    ["make a CV for Acme Widgets", "build_resume"],
    ["tailor my resume to help desk", "build_resume"],
    ["write my letter for Acme", "write_letter"],
    ["write a cover letter for acme", "write_letter"],
    ["make my cover letter for Help Desk", "write_letter"],
    ["match Acme", "match"],
    ["how well do I fit acme", "match"],
    ["score me against help desk analyst", "match"],
  ])("%s → %s", (t, kind) => {
    expect(cmd(t)).toEqual({ kind, job: ACME });
  });

  it("a word that fits two jobs asks which one", () => {
    const got = parse("apply to Northwind", { ...DATA, jobs: [...DATA.jobs, NORTH2] });
    expect(got.command).toBeUndefined();
    expect(got.message).toBe("Which one?");
    expect(got.choices.map((c) => (c as { job: AskJob }).job.savedJobId).sort()).toEqual(["s-2", "s-5"]);
  });

  it("no job named: offers jobs not applied to yet", () => {
    const got = parse("build my résumé", DATA);
    expect(got.message).toBe("Which job?");
    expect(got.choices[0]).toEqual({ kind: "build_resume", job: ACME });
  });

  it("'this' is the job page you're on", () => {
    const here = { ...DATA, currentListingId: "l-2" };
    expect(cmd("apply to this", here)).toEqual({ kind: "apply", job: NORTH });
    expect(cmd("write my letter", here)).toEqual({ kind: "write_letter", job: NORTH });
    expect(cmd("match this job", here)).toEqual({ kind: "match", job: NORTH });
  });

  it("a job made from an email can't be applied to from here", () => {
    const got = parse("apply to Quillfeather", DATA);
    expect(got.command).toBeUndefined();
    expect(got.message).toMatch(/No saved job matches/);
    // …but can still be matched.
    expect(cmd("match quillfeather")).toEqual({ kind: "match", job: EMAIL });
  });

  it("a typo still finds the job", () => {
    expect(cmd("apply to acm")).toEqual({ kind: "apply", job: ACME });
  });

  it("no saved jobs", () => {
    expect(parse("apply to this", { ...DATA, jobs: [] }).message).toBe("You have no saved jobs yet.");
  });

  it("opens the job's page with the builder", () => {
    expect(routeFor({ kind: "build_resume", job: ACME })).toBe("/jobs/l-1?build=resume");
    expect(routeFor({ kind: "write_letter", job: ACME })).toBe("/jobs/l-1?build=letter");
    expect(routeFor({ kind: "match", job: ACME })).toBe("/jobs/l-1");
    expect(routeFor({ kind: "show_applied" })).toBe("/jobs?applied=1");
  });
});

describe("what changes data waits for a tap", () => {
  it("run, stop and apply change things; the rest only open or answer", () => {
    expect(changesData({ kind: "run_bot", bot: DATA.bots[0] })).toBe(true);
    expect(changesData({ kind: "stop_bot", bot: DATA.bots[1] })).toBe(true);
    expect(changesData({ kind: "apply", job: ACME })).toBe(true);
    for (const c of [
      { kind: "build_resume", job: ACME },
      { kind: "find", title: "x", place: null },
      { kind: "needs_me" },
      { kind: "show_applied" },
    ] as Command[]) {
      expect(changesData(c)).toBe(false);
    }
    expect(routeFor({ kind: "apply", job: ACME })).toBeNull();
    expect(routeFor({ kind: "run_bot", bot: DATA.bots[0] })).toBeNull();
  });
});

describe("unknown words and suggestions", () => {
  it("unknown text says Try: with commands", () => {
    const got = parse("make me a sandwich", DATA);
    expect(got.command).toBeUndefined();
    expect(got.message).toMatch(/Try:/);
    expect(got.choices.length).toBeGreaterThan(0);
  });
  it("empty shows starters", () => {
    const s = starters(DATA).map(phrase);
    expect(s[0]).toBe("what needs me?");
    expect(s).toContain("run my Morning IT");
    expect(s).toContain("apply to Help Desk Analyst at Acme Widgets");
    expect(suggest("", DATA)).toEqual(starters(DATA));
  });
  it("typing a verb shows that verb with your names", () => {
    const s = suggest("ap", DATA).map(phrase);
    expect(s.length).toBeGreaterThan(0);
    expect(s.slice(0, 2).every((p) => p.startsWith("apply to"))).toBe(true);
    expect(s.every((p) => p.startsWith("apply to") || p === "show my applied jobs")).toBe(true);
    // Applied or email-made jobs aren't offered to apply to.
    expect(s.join("|")).not.toMatch(/Bramblewood|Quillfeather/);
  });
  it("typing a name shows what you can do with it", () => {
    const s = suggest("acme", DATA).map(phrase);
    expect(s).toContain("apply to Help Desk Analyst at Acme Widgets");
    expect(s).toContain("match Help Desk Analyst at Acme Widgets");
  });
  it("run m → run my Morning IT first", () => {
    expect(phrase(suggest("run m", DATA)[0])).toBe("run my Morning IT");
  });
  it("find … always offers that very search", () => {
    expect(phrase(suggest("find barista near Ogdenville", DATA)[0])).toBe("find barista near Ogdenville");
  });
  it("every suggestion parses back to itself", () => {
    for (const c of suggest("a", DATA, 20).concat(starters(DATA))) {
      expect(cmd(phrase(c))).toEqual(c);
    }
  });
  it("closeness ranks names", () => {
    expect(closeness("acme", "Help Desk Analyst Acme Widgets")).toBeGreaterThan(0.9);
    expect(closeness("zebra", "Help Desk Analyst Acme Widgets")).toBe(0);
  });
});

describe("twin jobs (same title and company)", () => {
  const A = job("6", "Cashier", "Kwik Example", { location: "Springfield, IL", savedAt: "2026-11-02T10:00:00Z" });
  const B = job("7", "Cashier", "Kwik Example", { location: "Shelbyville, IL", savedAt: "2026-11-20T10:00:00Z" });
  const TWINS = { ...DATA, jobs: tagTwins([A, B, ACME]) };

  it("get their place as a tag; a unique job gets none", () => {
    expect(TWINS.jobs.map((j) => j.tag)).toEqual(["Springfield, IL", "Shelbyville, IL", undefined]);
    expect(jobName(TWINS.jobs[1])).toBe("Cashier at Kwik Example (Shelbyville, IL)");
  });
  it("the same place: the day each was saved; no dates either: saved 1, 2", () => {
    const same = tagTwins([{ ...A, location: "Ogdenville" }, { ...B, location: "Ogdenville" }]);
    expect(same[0].tag).toMatch(/^saved /);
    expect(same[0].tag).not.toBe(same[1].tag);
    const bare = tagTwins([{ ...A, location: undefined, savedAt: undefined }, { ...B, location: undefined, savedAt: undefined }]);
    expect(bare.map((j) => j.tag)).toEqual(["saved 1", "saved 2"]);
  });
  it("both are offered, keyed by job, and each phrase picks its own", () => {
    const s = suggest("apply to cashier", TWINS);
    const keys = s.map(commandKey);
    expect(keys).toContain("apply|s-6");
    expect(keys).toContain("apply|s-7");
    expect(new Set(keys).size).toBe(keys.length);
    for (const c of s) expect(parse(phrase(c), TWINS).command).toEqual(c);
    const which = parse("apply to cashier", TWINS);
    expect(which.message).toBe("Which one?");
    expect(which.choices.map(phrase)).toEqual([
      "apply to Cashier at Kwik Example (Springfield, IL)",
      "apply to Cashier at Kwik Example (Shelbyville, IL)",
    ]);
  });
});

describe("Waiting for your OK: which cards", () => {
  const NOW = Date.parse("2026-11-30T12:00:00Z");
  const card = (id: string, mins: number) => ({
    confirm_id: id,
    summary: `Mark job ${id} as applied`,
    expires_at: new Date(NOW + mins * 60_000).toISOString(),
  });

  it("live cards oldest first; done ones gone", () => {
    const a = card("a", 20);
    const b = card("b", 5);
    const out = trayCards([a, b], new Map(), new Set(["x"]), new Set(), NOW);
    expect(out.map((s) => [s.card.confirm_id, s.expired])).toEqual([
      ["b", false],
      ["a", false],
    ]);
    expect(trayCards([a, b], new Map(), new Set(["a"]), new Set(), NOW)).toHaveLength(1);
  });
  it("a card that timed out while shown stays, greyed", () => {
    const old = card("c", -1);
    const seen = new Map([["c", old]]);
    expect(trayCards([], seen, new Set(), new Set(), NOW)).toEqual([{ card: old, expired: true }]);
    // Cleared: gone.
    expect(trayCards([], seen, new Set(["c"]), new Set(), NOW)).toEqual([]);
  });
  it("one answered elsewhere (still in time) just goes, and never comes back as Timed out", () => {
    const d = card("d", 10);
    const seen = new Map([["d", d]]);
    expect(answeredElsewhere([], seen, new Set(), NOW)).toEqual(["d"]);
    expect(trayCards([], seen, new Set(), new Set(), NOW)).toEqual([]);
    // The caller marks it done: later, past its time, still nothing.
    const later = NOW + 30 * 60_000;
    expect(trayCards([], seen, new Set(["d"]), new Set(), later)).toEqual([]);
    // Still listed, or gone after its time: not answered elsewhere.
    expect(answeredElsewhere([d], seen, new Set(), NOW)).toEqual([]);
    expect(answeredElsewhere([], seen, new Set(), later)).toEqual([]);
  });
  it("the server's 'too late' greys it at once", () => {
    const e = card("e", 10);
    expect(trayCards([e], new Map(), new Set(), new Set(["e"]), NOW)[0].expired).toBe(true);
  });
  it("words", () => {
    expect(timeLeft(card("f", 18).expires_at, NOW)).toBe("18 min left");
    expect(timeLeft(card("f", -1).expires_at, NOW)).toBe("");
    expect(asQuestion("Mark Acme as applied")).toBe("Mark Acme as applied?");
    expect(asQuestion("Can't be done any more: Not found")).toBe("Can't be done any more: Not found");
  });
});

describe("chip parts (0.55.1): the title may be cut, never what tells jobs apart", () => {
  it("a job command: verb + title, then company and twin tag", () => {
    const [a] = tagTwins([
      job("6", "Cashier", "Kwik Example", { location: "Springfield, IL" }),
      job("7", "Cashier", "Kwik Example", { location: "Shelbyville, IL" }),
    ]);
    expect(chipParts({ kind: "apply", job: a })).toEqual({
      main: "apply to Cashier",
      detail: "at Kwik Example (Springfield, IL)",
    });
    expect(chipParts({ kind: "build_resume", job: ACME })).toEqual({
      main: "build my résumé for Help Desk Analyst",
      detail: "at Acme Widgets",
    });
  });
  it("other commands: all main", () => {
    expect(chipParts({ kind: "needs_me" })).toEqual({ main: "what needs me?", detail: "" });
  });
});
