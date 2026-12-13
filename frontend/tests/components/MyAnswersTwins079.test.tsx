// 079 B4: a personal answer given once on a Job Catcher card is kept under
// two keys (what it asks, "@sensitive_veteran", and the very question,
// "@own:…"), as the 0.78.0 tester saw on Intel's veteran list: My answers
// showed it twice. One question, one answer: shown once; a change or a
// delete reaches both.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const del = vi.fn();
const put = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    post: vi.fn(),
    put: (...args: unknown[]) => put(...args),
    patch: vi.fn(),
    delete: (...args: unknown[]) => del(...args),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { SavedAnswersCard } from "@/components/settings/SavedAnswersCard";

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const Q = "Please indicate your veteran status.";
const OPTIONS = ["I am not a veteran", "I identify as one or more of the classifications of protected veteran listed above", "I do not wish to provide this information"];
const TWINS = [
  { question_key: "@sensitive_veteran", question_text: Q, answer: "I am not a veteran", options: OPTIONS, updated_at: "2026-12-12T19:27:00Z" },
  { question_key: "@own:please indicate your veteran status", question_text: Q, answer: "I am not a veteran", options: OPTIONS, updated_at: "2026-12-12T19:27:00Z" },
];

beforeEach(() => {
  get.mockReset();
  del.mockReset().mockResolvedValue(undefined);
  put.mockReset().mockImplementation((_url: string, body: unknown) => Promise.resolve(body));
});

describe("My answers: one row per question (079 B4)", () => {
  it("the veteran answer kept by one card tap is listed once", async () => {
    get.mockResolvedValue([...TWINS, { question_key: "which shift do you prefer", question_text: "Which shift do you prefer?", answer: "Mornings" }]);
    wrap(<SavedAnswersCard />);
    expect(await screen.findAllByText(Q)).toHaveLength(1);
    expect(screen.getByText("Your own answer: used on every site that asks this")).toBeInTheDocument();
    expect(screen.queryByText("Your own answer: used wherever this exact question is asked")).not.toBeInTheDocument();
    expect(screen.getByText("(2)")).toBeInTheDocument();
  });

  it("delete takes both keys away", async () => {
    get.mockResolvedValue(TWINS);
    wrap(<SavedAnswersCard />);
    await userEvent.click(await screen.findByRole("button", { name: `Delete the answer to ${Q}` }));
    const gone = del.mock.calls.map((c) => decodeURIComponent(String(c[0])).replace("/v1/users/me/custom-answers/", "")).sort();
    expect(gone).toEqual(["@own:please indicate your veteran status", "@sensitive_veteran"]);
  });

  it("a change reaches both keys", async () => {
    get.mockResolvedValue(TWINS);
    wrap(<SavedAnswersCard />);
    await userEvent.click(await screen.findByText(/Chosen from 3 choices/));
    await userEvent.click(screen.getByRole("button", { name: "I do not wish to provide this information" }));
    const keys = put.mock.calls.map((c) => (c[1] as { answers: { question_key: string; answer: string }[] }).answers[0]).map((b) => `${b.question_key}=${b.answer}`).sort();
    expect(keys).toEqual(["@own:please indicate your veteran status=I do not wish to provide this information", "@sensitive_veteran=I do not wish to provide this information"]);
  });

  it("two different answers to the same words stay two rows (nothing hidden that differs)", async () => {
    get.mockResolvedValue([TWINS[0], { ...TWINS[1], answer: "I do not wish to provide this information" }]);
    wrap(<SavedAnswersCard />);
    expect(await screen.findAllByText(Q)).toHaveLength(2);
  });
});
