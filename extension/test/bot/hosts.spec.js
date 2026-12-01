// Where the bot may go (spec 046 C): https on the board's own hosts only.
import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { onSite } from "../../src/bot/hosts.js";
import { readPage } from "../../src/bot/page.js";

describe("onSite", () => {
  it("takes the board's own https hosts and their subdomains", () => {
    expect(onSite("indeed", "https://www.indeed.com/jobs?q=x")).toBe(true);
    expect(onSite("indeed", "https://ca.indeed.com/viewjob?jk=1")).toBe(true);
    expect(onSite("indeed", "https://indeed.com/")).toBe(true);
    expect(onSite("ziprecruiter", "https://www.ziprecruiter.com/c/A/Job/B")).toBe(true);
    expect(onSite("linkedin", "https://www.linkedin.com/jobs/view/1/")).toBe(true);
  });

  it("drops everything else", () => {
    expect(onSite("indeed", "http://www.indeed.com/jobs")).toBe(false); // not https
    expect(onSite("indeed", "https://www.indeed.com.example.net/jobs")).toBe(false);
    expect(onSite("indeed", "https://notindeed.com/jobs")).toBe(false);
    expect(onSite("indeed", "https://www.ziprecruiter.com/jobs")).toBe(false); // another board
    expect(onSite("linkedin", "https://user:pw@www.linkedin.com/")).toBe(false);
    expect(onSite("linkedin", "javascript:alert(1)")).toBe(false);
    expect(onSite("linkedin", "not a link")).toBe(false);
    expect(onSite("monster", "https://www.monster.com/")).toBe(false);
  });

  it("lab pages on this computer count only when asked (the browser tests)", () => {
    expect(onSite("indeed", "http://localhost:5555/lab/bot/x.html")).toBe(false);
    expect(onSite("indeed", "http://localhost:5555/lab/bot/x.html", { local: true })).toBe(true);
    expect(onSite("indeed", "http://evil.example/x", { local: true })).toBe(false);
  });
});

describe("readPage drops links off the board", () => {
  function docFrom(html) {
    const w = new Window();
    w.document.write(html);
    return w.document;
  }
  const page = `<html><head><link rel="next" href="https://evil.example/page2"></head><body><h1>2 jobs</h1>
    <script type="application/ld+json">{"@type":"ItemList","itemListElement":[
      {"name":"Help Desk Analyst","url":"https://www.ziprecruiter.com/c/Quillfeather-Supply/Job/Help-Desk-Analyst?jid=1"},
      {"name":"Free Money","url":"https://evil.example/job"},
      {"name":"Plain Http","url":"http://www.ziprecruiter.com/c/X/Job/Y"}]}</script></body></html>`;

  it("keeps only https rows on the site, and no off-site next page", () => {
    const out = readPage(docFrom(page), "https://www.ziprecruiter.com/jobs-search?search=help", "ziprecruiter", "results");
    expect(out.rows.map((r) => r.title)).toEqual(["Help Desk Analyst"]);
    expect(out.nextUrl).toBeNull();
  });
});
