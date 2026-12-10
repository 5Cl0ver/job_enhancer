/**
 * An email action pressed while an email check runs (spec 067): the server
 * answers 409 "A check is running"; the app waits for the check and does it
 * then, instead of showing an error.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/session", () => ({ freshToken: () => Promise.resolve(null) }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getSession: () => Promise.resolve({ data: { session: { access_token: "t" } } }) },
  }),
}));
const loading = vi.fn();
vi.mock("sonner", () => ({ toast: { loading: (...a: unknown[]) => loading(...a), dismiss: vi.fn() } }));

import { ApiError, api } from "@/lib/api";

const fetchMock = vi.fn();
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const running = () => json(409, { detail: "A check is running. Try again in a moment." });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("email actions during a check", () => {
  it("waits for the check, then does it", async () => {
    fetchMock.mockResolvedValueOnce(running()).mockResolvedValueOnce(running()).mockResolvedValueOnce(json(200, { ok: 1 }));
    const done = api.post("/v1/email/events/e1/dismiss", {});
    await vi.runAllTimersAsync();
    await expect(done).resolves.toEqual({ ok: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(loading).toHaveBeenCalledWith("Waiting for the email check to finish…", expect.anything());
  });

  it("any other 409 is still an error, at once", async () => {
    fetchMock.mockResolvedValueOnce(json(409, { detail: "Nothing to undo" }));
    const done = api.post("/v1/email/events/e1/undo", {});
    const caught = done.catch((e) => e);
    await vi.runAllTimersAsync();
    expect(await caught).toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("the wait never sticks", () => {
  it("clears its message when the connection drops mid-wait", async () => {
    const { toast } = await import("sonner");
    fetchMock.mockResolvedValueOnce(running()).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const done = api.post("/v1/email/events/e1/dismiss", {}).catch((e) => e);
    await vi.runAllTimersAsync();
    expect(await done).toBeInstanceOf(TypeError);
    expect(toast.dismiss).toHaveBeenCalled();
  });
});
