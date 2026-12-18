// Spec 090 US6 (FR-601): the old dead-end messages are gone from Job
// Catcher's code (comments aside), and a press that didn't start is pressed
// again once by itself before "Didn't start. Try once more." is said.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PRESS_SAYS, pressSays, retryOnce } from "../panel/src/lib/press.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(js|ts|tsx)$/.test(n) ? [p] : [];
  });
}
const code = [...files(join(root, "src")), ...files(join(root, "panel", "src"))]
  .map((p) => [p, readFileSync(p, "utf8").split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n")]);

const OLD = [
  "Only you answer this one",
  "Only you write this one",
  "Pick the job first",
  "Couldn't find an answer your résumé backs",
  "Couldn't write a draft that sticks",
  "This job has no résumé picked",
  "Choose whose résumé this application uses",
  "Choose a job first",
  "Choose the job in the list first",
  "Checking what stuck",
  "Use AI needs Smart boost on",
  "Drafts need Smart boost on",
  "Job Catcher can't work this kind of box yet",
  "couldn't put it back as it was",
  "Not sure which answer this asks for",
  "The page didn't take it",
];

describe("the old messages are gone (FR-601)", () => {
  it.each(OLD)("%s", (old) => {
    expect(code.filter(([, text]) => text.includes(old)).map(([p]) => p)).toEqual([]);
  });
});

describe("a press that didn't start is pressed again once by itself", () => {
  it.each([[null], [{ ok: false, timedOut: true }], [{ ok: false }], [{ ok: true, stepMoved: true }], [{ ok: false, problem: "moved" }]])("%j", (r) => {
    expect(retryOnce(r)).toBe(true);
  });
  it("never while a fill is running, nor for a problem the status line says", () => {
    expect(retryOnce({ ok: false, busy: true })).toBe(false);
    expect(retryOnce({ ok: false, problem: "signed_out" })).toBe(false);
    expect(retryOnce({ ok: true })).toBe(false);
  });
  it("then says it plainly", () => {
    expect(pressSays(null)).toBe("Didn't start. Try once more.");
    expect(PRESS_SAYS.failed).toBe("Didn't start. Try once more.");
  });
});
