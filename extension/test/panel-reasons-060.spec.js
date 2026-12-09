// @vitest-environment happy-dom
// Spec 060: every reason a box is left for the user is said in the panel in
// plain words — a reason the engine can give is never shown as a bare
// "Needs you" (or dropped).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WHY } from "../panel/src/views/Apply.tsx";

const session = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "autofill", "session.js"), "utf8");

describe("reasons the panel shows", () => {
  it("a kept answer with no matching choice says so", () => {
    expect(WHY.no_option_match).toBe("None of the choices matched your saved answer");
  });

  it("every reason the engine lists a box under has its words", () => {
    const listed = /const LEFT_FOR_YOU = new Set\(\[([^\]]+)\]\)/.exec(session)[1].match(/"([a-z_]+)"/g).map((s) => s.slice(1, -1));
    expect(listed).toContain("no_option_match");
    for (const reason of listed) expect(WHY[reason], reason).toBeTruthy();
  });
});
