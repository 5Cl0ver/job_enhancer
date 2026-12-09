import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const patch = vi.fn();
const del = vi.fn();
const put = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    post: vi.fn(),
    put: (...args: unknown[]) => put(...args),
    patch: (...args: unknown[]) => patch(...args),
    delete: (...args: unknown[]) => del(...args),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { TaughtBoxesCard } from "@/components/autofill/TaughtBoxesCard";
import { SavedAnswersCard } from "@/components/settings/SavedAnswersCard";

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  get.mockReset();
  patch.mockReset().mockResolvedValue({});
  del.mockReset().mockResolvedValue(undefined);
});

describe("Boxes you taught (Autofill memory)", () => {
  it("lists taught boxes by site; a typed answer is changed in place, any box removed", async () => {
    get.mockResolvedValue([
      { id: "t1", site: "www.paycomonline.net", label: "legal first name", profile_key: "first_name", answer: null },
      { id: "t2", site: "careers.brightfold.example", label: "referral source", profile_key: null, answer: "A former colleague" },
    ]);
    wrap(<TaughtBoxesCard />);
    const paycom = await screen.findByRole("region", { name: "www.paycomonline.net" });
    expect(within(paycom).getByText("First name")).toBeInTheDocument();

    const box = screen.getByLabelText("Answer for referral source on careers.brightfold.example");
    await userEvent.clear(box);
    await userEvent.type(box, "Employee referral");
    const row = box.closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "Save" }));
    expect(patch).toHaveBeenCalledWith("/v1/autofill/taught/t2", { answer: "Employee referral" });

    await userEvent.click(screen.getByRole("button", { name: "Remove legal first name on www.paycomonline.net" }));
    expect(del).toHaveBeenCalledWith("/v1/autofill/taught/t1");
  });

  it("says how to teach one when there are none", async () => {
    get.mockResolvedValue([]);
    wrap(<TaughtBoxesCard />);
    expect(await screen.findByText(/Teach a box/)).toBeInTheDocument();
  });
});

describe("Saved answers show where each is used", () => {
  it("marks one-company answers and essays; opens filtered from the side panel", async () => {
    get.mockResolvedValue([
      { question_key: "which shift do you prefer", question_text: "Which shift do you prefer?", answer: "Mornings" },
      { question_key: "opus.example|have you worked for our company before", question_text: "Have you worked for our company before?", answer: "No" },
      { question_key: "essay|why do you want to work here", question_text: "Why do you want to work here?", answer: "Because…" },
    ]);
    wrap(<SavedAnswersCard initialQuery="worked for" />);
    expect(await screen.findByText("Only for opus.example")).toBeInTheDocument();
    expect(screen.queryByText("Which shift do you prefer?")).not.toBeInTheDocument(); // filtered
  });
});

describe("My answers: one plain list, with the choices each was picked from (spec 060)", () => {
  const VETERAN = {
    question_key: "@sensitive_veteran",
    question_text: "Veteran status",
    answer: "I am not a protected veteran",
    options: ["I identify as a protected veteran", "I am not a protected veteran", "I do not wish to self-identify"],
    widget: "select",
    host: "careers.quillmont.example",
    updated_at: "2026-12-01T10:00:00Z",
  };
  const SHIFT = { question_key: "which shift do you prefer", question_text: "Which shift do you prefer?", answer: "Mornings", updated_at: "2026-12-02T10:00:00Z" };

  it("shows the question, the answer and (folded away) its choices; no topic groups", async () => {
    get.mockResolvedValue([VETERAN, SHIFT]);
    wrap(<SavedAnswersCard />);
    const list = await screen.findByRole("list", { name: "My answers" });
    // Newest first, in one list.
    const rows = within(list).getAllByRole("textbox");
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["Answer to Which shift do you prefer?", "Answer to Veteran status"]);
    expect(screen.getByLabelText("Answer to Veteran status")).toHaveValue("I am not a protected veteran");
    expect(screen.getByText("Your own answer: used on every site that asks this")).toBeInTheDocument();
    expect(screen.queryByText(/Work eligibility|Categories|Other \(/)).not.toBeInTheDocument();
    // Folded away until asked for.
    const summary = screen.getByText("Chosen from 3 choices on careers.quillmont.example");
    expect(summary.closest("details")).not.toHaveAttribute("open");
    const choices = screen.getByRole("list", { name: "Choices for Veteran status", hidden: true });
    expect(within(choices).getAllByRole("button", { hidden: true }).map((b) => b.textContent)).toEqual(VETERAN.options);
    // An answer that was typed has no choices to show.
    expect(screen.queryByRole("list", { name: "Choices for Which shift do you prefer?", hidden: true })).not.toBeInTheDocument();
  });

  it("a tap on another choice saves it as the answer; delete still works", async () => {
    get.mockResolvedValue([VETERAN]);
    put.mockReset().mockResolvedValue([VETERAN]);
    wrap(<SavedAnswersCard />);
    await userEvent.click(await screen.findByText(/Chosen from 3 choices/));
    await userEvent.click(screen.getByRole("button", { name: "I do not wish to self-identify" }));
    expect(put).toHaveBeenCalledWith("/v1/users/me/custom-answers", {
      answers: [{ question_key: "@sensitive_veteran", question_text: "Veteran status", answer: "I do not wish to self-identify" }],
    });
    await userEvent.click(screen.getByRole("button", { name: "Delete the answer to Veteran status" }));
    expect(del).toHaveBeenCalledWith("/v1/users/me/custom-answers/%40sensitive_veteran");
  });

  it("a personal answer changed or deleted with one tap can be put back: Undo", async () => {
    get.mockResolvedValue([VETERAN]);
    put.mockReset().mockResolvedValue([VETERAN]);
    wrap(<SavedAnswersCard />);
    await userEvent.click(await screen.findByText(/Chosen from 3 choices/));
    await userEvent.click(screen.getByRole("button", { name: "I do not wish to self-identify" }));
    const changed = await screen.findByRole("status", { name: "Undo your last change" });
    expect(changed).toHaveTextContent("Changed your answer to “Veteran status”.");
    await userEvent.click(within(changed).getByRole("button", { name: "Undo" }));
    // The answer as it was, with the choices it was picked from.
    expect(put).toHaveBeenLastCalledWith("/v1/users/me/custom-answers", {
      answers: [{ question_key: "@sensitive_veteran", question_text: "Veteran status", answer: VETERAN.answer, options: VETERAN.options, widget: "select", host: VETERAN.host }],
    });
    expect(screen.queryByRole("status", { name: "Undo your last change" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Delete the answer to Veteran status" }));
    const deleted = await screen.findByRole("status", { name: "Undo your last change" });
    expect(deleted).toHaveTextContent("Deleted your answer to “Veteran status”.");
    await userEvent.click(within(deleted).getByRole("button", { name: "Undo" }));
    expect(put).toHaveBeenCalledTimes(3);
    expect(put).toHaveBeenLastCalledWith("/v1/users/me/custom-answers", {
      answers: [expect.objectContaining({ question_key: "@sensitive_veteran", answer: VETERAN.answer, options: VETERAN.options })],
    });
  });

  it("an everyday answer has no Undo banner (its box says Saved)", async () => {
    const SHIFT_LIST = { ...SHIFT, options: ["Mornings", "Evenings"] };
    get.mockResolvedValue([SHIFT_LIST]);
    put.mockReset().mockResolvedValue([SHIFT_LIST]);
    wrap(<SavedAnswersCard />);
    await userEvent.click(await screen.findByText(/Chosen from 2 choices/));
    await userEvent.click(screen.getByRole("button", { name: "Evenings" }));
    expect(put).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("status", { name: "Undo your last change" })).not.toBeInTheDocument();
  });
});

describe("Saved answers save on leave (spec 044)", () => {
  const ANSWERS = [
    { question_key: "which shift do you prefer", question_text: "Which shift do you prefer?", answer: "Mornings" },
    { question_key: "how did you hear", question_text: "How did you hear about us?", answer: "A friend" },
  ];

  it("saves two boxes at once, and keeps what was typed while one saved", async () => {
    get.mockResolvedValue(ANSWERS);
    const pending: (() => void)[] = [];
    put.mockReset().mockImplementation(
      () => new Promise((done) => pending.push(() => done(ANSWERS))),
    );
    wrap(<SavedAnswersCard />);
    const shift = await screen.findByLabelText("Answer to Which shift do you prefer?");
    const heard = screen.getByLabelText("Answer to How did you hear about us?");

    await userEvent.type(shift, " only");
    await userEvent.click(heard); // leaves the first box: it saves
    await userEvent.type(heard, " at work");
    await userEvent.click(shift); // the second saves too, while the first is still saving
    expect(put).toHaveBeenCalledTimes(2);

    await userEvent.type(shift, "!"); // typed more while its save was out
    pending.forEach((done) => done());
    expect(await screen.findAllByText("Saved")).not.toHaveLength(0);
    // The newer text stays, still to save.
    expect(shift).toHaveValue("Mornings only!");
    expect(screen.getAllByRole("button", { name: "Save" })).toHaveLength(1);
  });
});
