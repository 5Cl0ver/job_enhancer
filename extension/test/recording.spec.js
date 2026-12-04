// @vitest-environment happy-dom
// "Save this page for testing" (spec 053): the page as rendered (live values,
// shadow roots, hidden marks, box numbers, never scripts or passwords), every
// personal detail replaced before anything leaves, and nothing sent without
// the user's press. Invented applicant only.
import { describe, expect, it, vi } from "vitest";
import { bareUrl, kindsSaid, scrub, scrubText, secretsOf, snapshotHtml } from "../src/autofill/recording.js";
import { createRecorder, gzipJson, KIND } from "../src/background/recordPage.js";

const parse = (html) => new DOMParser().parseFromString(html, "text/html");

const COPY = {
  email: "wren.account@example.com",
  profile: {
    first_name: "Wren",
    last_name: "Calloway",
    email: "wren@example.com",
    phone: "(555) 010-4477",
    address_line1: "12 Larkspur Lane",
    city: "Harborview",
    postal_code: "97001",
    linkedin_url: "https://linkedin.com/in/wren-calloway-example",
  },
  history: {
    work: [{ company: "Bluefin Logistics", title: "Analyst", start_date: "2021-03" }],
    education: [{ school: "Harborview Community College" }],
  },
  answers: [
    { question_key: "why", answer: "I love building tidy shipping tools for small teams." },
    { question_key: "relocate", answer: "Yes" },
  ],
  resumeText: "Wren Calloway\nLed the move of 40 warehouse routes to a new planner",
};

describe("snapshotHtml: the page as it is now", () => {
  it("writes live values in, keeps the page's structure, drops what runs or loads", () => {
    const doc = parse(`<html><head><script>var stolen = 1</script><link rel="preload" href="about:blank"><style>.a{color:red}</style></head>
      <body><form action="/apply"><label for="f">First</label><input id="f" name="first" onclick="x()">
      <input type="password" id="pw"><input type="checkbox" id="c" value="yes"><textarea id="t"></textarea>
      <select id="s"><option>One</option><option>Two</option></select><img alt="Logo" width="20">
      <iframe src="about:blank"></iframe><a href="https://x.example/privacy">Privacy</a></form></body></html>`);
    doc.getElementById("f").value = "Typed";
    doc.getElementById("pw").value = "secret";
    doc.getElementById("c").checked = true;
    doc.getElementById("t").value = "Some <b> words";
    doc.getElementById("s").selectedIndex = 1;
    const html = snapshotHtml(doc, (el) => (el.id === "f" ? 0 : null));
    expect(html).not.toMatch(/<script|stolen|<link|onclick|secret/);
    expect(html).toContain("<style>.a{color:red}</style>");
    expect(html).toMatch(/<input id="f" name="first" value="Typed" data-jec-box="0">/);
    expect(html).toMatch(/<input type="checkbox" id="c" checked value="yes">/);
    expect(html).toContain("Some &lt;b&gt; words</textarea>");
    expect(html).toMatch(/<option>One<\/option><option selected>Two<\/option>/);
    expect(html).toContain('<img alt="Logo" width="20">');
    expect(html).toContain('<iframe data-jec-src="about:blank"></iframe>');
    expect(html).toContain('data-jec-href="https://x.example/privacy"');
    expect(html).toContain('data-jec-action="/apply"');
    // It loads back as the same page.
    const back = parse(html);
    expect(back.querySelector("#f").getAttribute("value")).toBe("Typed");
    expect(back.querySelector("#c").hasAttribute("checked")).toBe(true);
  });

  it("marks what the page hides, and keeps shadow roots", () => {
    // The window's own document: computed styles need a window.
    document.body.innerHTML = `<div id="h" style="display:none"><input id="x"></div><div id="host"></div>`;
    const root = document.getElementById("host").attachShadow({ mode: "open" });
    root.innerHTML = `<input id="inner" name="city">`;
    const html = snapshotHtml(document);
    expect(html).toMatch(/<div id="h" style="display:none" data-jec-hidden="display">/);
    expect(html).toContain('<div id="host"><template shadowrootmode="open"><input id="inner" name="city"></template></div>');
  });

  it("a long hidden value is a token, not a detail", () => {
    const doc = parse(`<body><input type="hidden" name="csrf" value="${"a".repeat(80)}"><input type="hidden" name="step" value="2"></body>`);
    const html = snapshotHtml(doc);
    expect(html).toContain('value="[LONG]"');
    expect(html).toContain('name="step" value="2"');
  });
});

describe("scrub: every personal detail out", () => {
  const secrets = secretsOf(COPY);

  it("knows the profile, the history, long answers and résumé lines; never yes/no", () => {
    const values = secrets.map(([, v]) => v);
    expect(values).toEqual(
      expect.arrayContaining(["Wren Calloway", "Wren", "Calloway", "wren@example.com", "wren.account@example.com", "(555) 010-4477", "12 Larkspur Lane", "Bluefin Logistics", "Harborview Community College", "2021-03"]),
    );
    expect(values).toContain("I love building tidy shipping tools for small teams.");
    expect(values).toContain("Led the move of 40 warehouse routes to a new planner");
    expect(values).not.toContain("Yes");
    expect(values).not.toContain("Analyst"); // a job title is the page's words too
    // Longest first: the full name is replaced before its parts.
    expect(values.indexOf("Wren Calloway")).toBeLessThan(values.indexOf("Wren"));
  });

  it("replaces exact values, any case, as typed or HTML-escaped, plus any other email and phone", () => {
    const counts = {};
    const out = scrubText(
      `<input value="Wren Calloway"><span>wren_calloway_resume.pdf</span><input value="wren@example.com">
       Call 555.010.4477 or 5550104477. Other: hr@acme.example, (555) 222-3333. Wrench stays. Job 12345678 stays.
       <input value="12 Larkspur Lane"> Harborview Community College; Harborview`,
      secrets,
      counts,
    );
    expect(out).not.toMatch(/Wren Calloway|wren@example|Larkspur|4477|hr@acme|222-3333/i);
    expect(out).toContain('value="[FULL_NAME]"');
    expect(out).toContain("[FIRST_NAME]_[LAST_NAME]_resume.pdf");
    expect(out).toContain("Wrench stays");
    expect(out).toContain("Job 12345678 stays");
    expect(out).toContain("[SCHOOL]; [CITY]");
    expect(counts.EMAIL).toBe(2);
    expect(counts.PHONE).toBe(3);
  });

  it("scrubs every string in the recording and counts by kind", () => {
    const rec = { kind: KIND, url: "https://jobs.example.com/a", frames: [{ html: "<p>Wren from Bluefin Logistics</p>", boxes: [{ label: "Wren?" }] }] };
    const { recording, replaced, byKind } = scrub(rec, secrets);
    expect(recording.frames[0].html).toBe("<p>[FIRST_NAME] from [EMPLOYER]</p>");
    expect(recording.frames[0].boxes[0].label).toBe("[FIRST_NAME]?");
    expect(replaced).toBe(3);
    expect(recording.replaced).toBe(3);
    expect(kindsSaid(byKind)).toEqual(["first name ×2", "employer ×1"]);
  });

  it("an address without its query or fragment", () => {
    expect(bareUrl("https://jobs.example.com/apply/7?email=wren@example.com#top")).toBe("https://jobs.example.com/apply/7");
    expect(bareUrl("not a url")).toBe("");
  });
});

describe("the recorder: prepare, preview, send only on press", () => {
  const frames = [{ frameId: 0, html: "<input value='Wren'>", boxes: [{ box: 0, label: "First name" }] }];
  const make = (over = {}) => {
    const post = vi.fn(async () => ({ ok: true }));
    let t = 1_000;
    const r = createRecorder({
      version: "0.58.1",
      collect: async () => ({ url: "https://jobs.example.com/apply/7?token=abc", frames }),
      readCopy: async () => COPY,
      post,
      now: () => t,
      ...over,
    });
    return { r, post, later: (ms) => (t += ms) };
  };

  it("prepares a scrubbed, packed recording and sends nothing until Send", async () => {
    const { r, post } = make();
    const res = await r.prepare(7);
    expect(res).toMatchObject({ ok: true, preview: { replaced: 1, kinds: ["first name ×1"], frames: 1, boxes: 1 } });
    expect(post).not.toHaveBeenCalled();
    expect(await r.send(7)).toEqual({ ok: true });
    const [bytes] = post.mock.calls[0];
    const body = JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text());
    expect(body).toMatchObject({ kind: KIND, version: "0.58.1", url: "https://jobs.example.com/apply/7", replaced: 1 });
    expect(body.frames[0].html).toBe("<input value='[FIRST_NAME]'>");
    // Sent once: a second press needs a new recording.
    expect(await r.send(7)).toEqual({ ok: false, error: "Save the page again first." });
  });

  it("Cancel drops it; an old preview must be made again", async () => {
    const { r, post, later } = make();
    await r.prepare(7);
    r.cancel(7);
    expect((await r.send(7)).ok).toBe(false);
    await r.prepare(7);
    later(11 * 60_000);
    expect((await r.send(7)).ok).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });

  it("a failed send can be tried again", async () => {
    const post = vi.fn().mockResolvedValueOnce({ ok: false, error: "Server busy" }).mockResolvedValueOnce({ ok: true });
    const { r } = make({ post });
    await r.prepare(7);
    expect(await r.send(7)).toEqual({ ok: false, error: "Server busy" });
    expect(await r.send(7)).toEqual({ ok: true });
  });

  it("signed out, or a page with no reader: says so, holds nothing", async () => {
    expect((await make({ readCopy: async () => null }).r.prepare(7)).error).toMatch(/Sign in/);
    expect((await make({ collect: async () => ({ url: "", frames: [] }) }).r.prepare(7)).error).toMatch(/Refresh/);
  });

  it("packs with gzip", async () => {
    const bytes = await gzipJson({ a: 1 });
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
  });
});
