/**
 * A stale sign-in token (spec 052): the request gets a new token and tries
 * once more; only when there's no way back does the user sign in again, and
 * then they come back to the page they were on.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const freshToken = vi.fn();
vi.mock("@/lib/session", () => ({ freshToken: () => freshToken() }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getSession: () => Promise.resolve({ data: { session: { access_token: "old" } } }) },
  }),
}));

import { api } from "@/lib/api";

const fetchMock = vi.fn();
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let href = "";
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  href = "";
  vi.stubGlobal("location", {
    pathname: "/jobs/abc",
    search: "?tab=files",
    hash: "",
    origin: "http://localhost",
    get href() {
      return href;
    },
    set href(v: string) {
      href = v;
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("a 401", () => {
  it("tries once more with a new token, and the user never notices", async () => {
    fetchMock.mockResolvedValueOnce(json(401, { detail: "expired" })).mockResolvedValueOnce(json(200, { ok: 1 }));
    freshToken.mockResolvedValue("new");
    expect(await api.get("/v1/me")).toEqual({ ok: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("Bearer new");
    expect(href).toBe("");
  });

  it("sends the user to sign in, then back to this page, when there's no way back", async () => {
    fetchMock.mockResolvedValue(json(401, { detail: "expired" }));
    freshToken.mockResolvedValue(null);
    await expect(api.get("/v1/me")).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(href).toBe(`/login?redirect=${encodeURIComponent("/jobs/abc?tab=files")}`);
  });
});
