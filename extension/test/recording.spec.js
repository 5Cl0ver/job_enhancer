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
      <iframe src="about:blank"></iframe><a href="https://x.example/privacy?ref=wren%40example.com#top">Privacy</a></form></body></html>`);
    doc.getElementById("f").value = "Typed";
    doc.getElementById("pw").value = "secret";
    doc.getElementById("c").checked = true;
    doc.getElementById("t").value = "Some <b> words";
    doc.getElementById("s").selectedIndex = 1;
    const html = snapshotHtml(doc, { boxOf: (el) => (el.id === "f" ? 0 : null) });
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

  it("a long hidden value is a token, not a detail (old rule kept)", () => {
    const doc = parse(`<body><input type="hidden" name="csrf" value="${"a".repeat(80)}"><input type="hidden" name="step" value="2"></body>`);
    const html = snapshotHtml(doc);
    expect(html).toContain('value="[TOKEN]"');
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
    expect(out).toContain("[FULL_NAME]_resume.pdf");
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

  it("a second Send while the first is still uploading never sends it twice (071 P)", async () => {
    let finish;
    const post = vi.fn(() => new Promise((r) => (finish = r)));
    const { r } = make({ post });
    await r.prepare(7);
    const first = r.send(7); // the panel stopped waiting on this one…
    const again = await r.send(7); // …and the user pressed Send again
    expect(again).toMatchObject({ ok: false, busy: true });
    expect(post).toHaveBeenCalledTimes(1);
    finish({ ok: true });
    expect(await first).toEqual({ ok: true });
    expect(post).toHaveBeenCalledTimes(1);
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

// ---- Review of PR #142: every leak, checked on the FINAL payload Send posts ----

/** Prepare and send one recording; the posted bytes unpacked, as text and as JSON. */
async function sentPayload(frames, copy = COPY, url = "https://jobs.example.com/apply/7") {
  const post = vi.fn(async () => ({ ok: true }));
  const r = createRecorder({ version: "0.58.1", collect: async () => ({ url, frames }), readCopy: async () => copy, post });
  const prep = await r.prepare(1);
  expect(prep.ok, prep.error).toBe(true);
  expect(await r.send(1)).toEqual({ ok: true });
  const text = await new Response(new Blob([post.mock.calls[0][0]]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  return { text, body: JSON.parse(text), prep };
}
const frameOf = (html, extra = {}) => [{ frameId: 0, url: "https://jobs.example.com/apply/7", html, boxes: [], ...extra }];
const withProfile = (profile) => ({ ...COPY, profile: { ...COPY.profile, ...profile } });

describe("leak 1: phones by their digits, any separators, with or without +1", () => {
  it.each([
    ["(555) 123-4567", "+15551234567"],
    ["+1 555 123 4567", "5551234567"],
    ["555-123-4567", "555-1234567"],
    ["555.123.4567", "tel:+1-555-123-4567"],
    ["5551234567", "1 (555) 123 4567"],
  ])("profile %s, page %s", async (profilePhone, onPage) => {
    const { text } = await sentPayload(frameOf(`<input value="${onPage}"><a data-x="${onPage}">call</a>`), withProfile({ phone: profilePhone }));
    expect(text.replace(/\D/g, "")).not.toContain("5551234567");
    expect(text).toContain("[PHONE]");
  });

  it("an id that isn't the phone stays", async () => {
    const { text } = await sentPayload(frameOf(`<p>Job 4815162342</p>`), withProfile({ phone: "555-123-4567" }));
    expect(text).toContain("4815162342");
  });
});

describe("leak 2: links keep no query, fragment or session; percent-encoding can't hide a detail", () => {
  it("links, frames and form actions lose their queries", async () => {
    const doc = parse(`<body><form action="/apply;jsessionid=ABC123DEF?step=2"><a href="https://x.example/apply?email=wren.c%40example.com&name=Wren%20Calloway#me">Go</a>
      <iframe src="about:blank?applicant=Wren%20Calloway"></iframe></form></body>`);
    const { text } = await sentPayload(frameOf(snapshotHtml(doc)));
    expect(text).not.toMatch(/wren|calloway|jsessionid|ABC123|applicant=|step=2/i);
    expect(text).toContain('data-jec-href=\\"https://x.example/apply\\"');
    expect(text).toContain('data-jec-src=\\"about:blank\\"');
    expect(text).toContain('data-jec-action=\\"/apply\\"');
  });

  it("percent-encoded text anywhere else is read as it is, then scrubbed", async () => {
    const html = `<div data-next="/next?who=Wren%20Calloway%2C%20wren.c%40example.com&tel=%2B15550104477">x</div><p>Wren+Calloway</p>`;
    const { text } = await sentPayload(frameOf(html));
    expect(text).not.toMatch(/wren|calloway|0104477|%40/i);
  });
});

describe("leak 3: everything the user wrote is known", () => {
  const copy = {
    ...COPY,
    profile: { ...COPY.profile, how_heard: "Meetup at Riverside Hall", desired_salary: 120000, address_line1: "12 Larkspur Lane" },
    answers: [
      { question_key: "nick", answer: "Kestrel" },
      { question_key: "relocate", answer: "Yes" },
      { question_key: "years", answer: "5" },
    ],
    taught: [{ id: "t1", answer: "Bluebird Fleet Partners referral" }],
  };

  it("taught answers, every saved answer (not Yes or a short number), how heard, salary forms, street abbreviations", async () => {
    const html = `<input value="Kestrel"><input value="Bluebird Fleet Partners referral"><input value="Meetup at Riverside Hall">
      <input value="$120,000"><input value="120k"><input value="120000"><input value="12 Larkspur Ln."><input value="12 larkspur lane">
      <select><option selected>Yes</option></select><p>5 years</p>`;
    const { text } = await sentPayload(frameOf(html), copy);
    expect(text).not.toMatch(/Kestrel|Bluebird|Riverside|120,000|120k|120000|Larkspur/i);
    expect(text).toContain("<option selected>Yes</option>");
    expect(text).toContain("5 years");
  });

  it("the cover letter the fill used is taken out, and never sent itself", async () => {
    const letter = "I have spent four years planning freight routes for small coastal fleets.\nThank you for reading my letter today, it means a lot to me.";
    const html = `<textarea>${letter}</textarea>`;
    const { text, body } = await sentPayload(frameOf(html, { letter }), copy);
    expect(text).not.toMatch(/freight routes|coastal fleets|Thank you for reading/);
    expect(text).toContain("[LETTER]");
    expect(body.frames[0]).not.toHaveProperty("letter");
  });
});

describe("leak 4: self-ID, work authorization and sponsorship choices aren't kept", () => {
  const html = () => {
    const doc = parse(`<body>
      <label for="g">Gender</label><select id="g" name="gender"><option>Female</option><option>Male</option></select>
      <fieldset><legend>Are you a protected veteran?</legend><input type="radio" name="v" value="yes"><input type="radio" name="v" value="no"></fieldset>
      <fieldset><legend>Race / ethnicity</legend><input type="checkbox" name="r1" value="Hispanic or Latino"></fieldset>
      <input type="checkbox" id="auth" name="authorized_to_work" value="1">
      <select id="sp" name="q_17"><option>Yes</option><option>No</option></select>
      <input id="dis" name="q_18" value="I have a disability">
      <select id="tz" name="timezone"><option>Pacific</option><option>Eastern</option></select></body>`);
    doc.getElementById("g").selectedIndex = 0;
    doc.querySelector("input[name=v][value=no]").checked = true;
    doc.querySelector("input[name=r1]").checked = true;
    doc.getElementById("auth").checked = true;
    doc.getElementById("sp").selectedIndex = 1;
    doc.getElementById("tz").selectedIndex = 1;
    // What Job Catcher read the unnamed ones as.
    const q = new Map([
      [doc.getElementById("sp"), "Will you now or in the future require sponsorship?"],
      [doc.getElementById("dis"), "Disability status"],
    ]);
    return snapshotHtml(doc, { questionOf: (el) => q.get(el) });
  };

  it("keeps every choice, drops which one was picked; other questions keep theirs", async () => {
    const { text } = await sentPayload(frameOf(html()));
    expect(text).toContain("<option>Female</option><option>Male</option>");
    expect(text).not.toMatch(/<option selected>(Female|No)<\/option>/);
    expect(text).not.toMatch(/name=\\"(v|r1|authorized_to_work)\\"[^>]*checked/);
    expect(text).toMatch(/name=\\"v\\" value=\\"no\\"/);
    expect(text).not.toContain("I have a disability");
    expect(text).toContain("<option selected>Eastern</option>");
  });
});

describe("re-check: decoded text is never written back live", () => {
  it("%3Cscript%3E, %22 and %25 stay inert and unchanged in the payload", async () => {
    const doc = parse(`<body><p>%3Cimg src=x onerror=alert(1)%3E</p><p>%3Cscript%3Ealert(1)%3C/script%3E</p><p>100%25 remote</p><input id="i"></body>`);
    doc.getElementById("i").value = "a%22 onfocus=%22alert(1)";
    const html = snapshotHtml(doc);
    const { body } = await sentPayload(frameOf(html));
    const sent = body.frames[0].html;
    expect(sent).toBe(html); // nothing personal: every byte as it was
    expect(sent).toContain("<p>%3Cimg src=x onerror=alert(1)%3E</p>");
    expect(sent).toContain("<p>%3Cscript%3Ealert(1)%3C/script%3E</p>");
    expect(sent).toContain("100%25 remote");
    expect(sent).toContain('value="a%22 onfocus=%22alert(1)"');
    // Read as a page: still only text and one input, no new element or handler.
    const back = parse(sent);
    expect(back.querySelectorAll("img, script")).toHaveLength(0);
    expect(back.querySelector("input").getAttribute("onfocus")).toBeNull();
    expect(back.querySelector("input").getAttribute("value")).toBe("a%22 onfocus=%22alert(1)");
  });

  it("an encoded run with a detail is scrubbed and written back encoded, never as markup", async () => {
    const html = `<a data-x="/n?who=Wren%20Calloway%22%3E%3Cimg%20src=x%20onerror=alert(1)%3E">x</a>`;
    const { body } = await sentPayload(frameOf(html));
    const sent = body.frames[0].html;
    expect(sent).not.toMatch(/Wren|Calloway/i);
    expect(sent).toContain("[FULL_NAME]");
    const back = parse(sent);
    expect(back.querySelectorAll("img")).toHaveLength(0);
    expect(back.querySelector("a").getAttributeNames()).toEqual(["data-x"]);
    expect(back.querySelector("a").getAttribute("data-x")).toBe("/n?who=[FULL_NAME]%22%3E%3Cimg src=x onerror=alert(1)%3E");
  });
});

describe("re-check: overlapping values and joined names leave nothing behind", () => {
  it('"Referred by Jane" + "Jane Doe": no "Doe" left', async () => {
    const copy = {
      ...COPY,
      answers: [
        { question_key: "ref", answer: "Referred by Jane" },
        { question_key: "who", answer: "Jane Doe" },
      ],
    };
    const { text } = await sentPayload(frameOf(`<input value="Referred by Jane Doe"><p>Jane Doe said hi</p>`), copy);
    expect(text).not.toMatch(/Jane|Doe|Referred/);
    expect(text).toContain('value=\\"[ANSWER]\\"');
  });

  it("joined names in file names and text: WrenCalloway, CallowayWren, wcalloway, wrenc", async () => {
    const html = `<span>WrenCalloway_Resume.pdf</span><span>calloway-wren.pdf</span><span>CallowayWren.docx</span><span>wcalloway.pdf</span><span>resume_wrenc.pdf</span>`;
    const { text } = await sentPayload(frameOf(html));
    expect(text).not.toMatch(/wren|calloway/i);
    expect(text).toContain("_Resume.pdf");
  });
});

describe("hidden inputs: tokens and ids dropped", () => {
  it("by name, or by looking like a token", async () => {
    const doc = parse(`<body><input type="hidden" name="job_id" value="12345"><input type="hidden" name="resumator-sfdc-id" value="a0B5f00000Xyz">
      <input type="hidden" name="authenticity_token" value="abc"><input type="hidden" name="ref" value="a8F3kd93JdkLs02kd9xQ">
      <input type="hidden" name="step" value="2"></body>`);
    const { text } = await sentPayload(frameOf(snapshotHtml(doc)));
    expect(text).not.toMatch(/12345|a0B5f|abc\\"|a8F3kd/);
    expect(text.match(/\[TOKEN\]/g)).toHaveLength(4);
    expect(text).toContain('name=\\"step\\" value=\\"2\\"');
  });
});

describe("See what will be sent", () => {
  it("the preview carries exactly the pages Send sends", async () => {
    const post = vi.fn(async () => ({ ok: true }));
    const frames = frameOf("<p>Wren</p>", { boxes: [{ label: "Name", kind: "text", decision: "filled (profile)" }] });
    const r = createRecorder({ version: "0.58.1", collect: async () => ({ url: "https://jobs.example.com/a", frames }), readCopy: async () => COPY, post });
    const prep = await r.prepare(1);
    await r.send(1);
    const body = JSON.parse(await new Response(new Blob([post.mock.calls[0][0]]).stream().pipeThrough(new DecompressionStream("gzip"))).text());
    expect(prep.sent).toEqual([{ url: "https://jobs.example.com/apply/7", html: body.frames[0].html, boxes: ["Name · text · filled (profile)"] }]);
  });
});
