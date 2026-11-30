// Spec 044: screening answers kept by meaning, and Sensitive answers that stay
// off until the user turns one on. Invented person.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const put = vi.fn();
const del = vi.fn();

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

import { MoreAnswersCard } from "@/components/autofill/MoreAnswersCard";

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const PROFILE = { first_name: "Alex", last_name: "Rivera", sensitive_answers: null };

beforeEach(() => {
  get.mockReset().mockImplementation((url: string) =>
    Promise.resolve(url.includes("custom-answers") ? [{ question_key: "@drug_test", question_text: "Willing to take a drug test?", answer: "Yes" }] : PROFILE),
  );
  put.mockReset().mockImplementation((_url: string, body: object) => Promise.resolve(body));
  del.mockReset().mockResolvedValue(undefined);
});

describe("More answers", () => {
  it("saves a screening answer under its meaning, and clears one set back to Ask me", async () => {
    wrap(<MoreAnswersCard />);
    expect(await screen.findByLabelText("Drug test")).toHaveValue("Yes");
    await userEvent.selectOptions(screen.getByLabelText("Background check"), "Yes");
    await userEvent.selectOptions(screen.getByLabelText("Drug test"), "");
    await userEvent.click(screen.getByRole("button", { name: "Save answers" }));
    expect(put).toHaveBeenCalledWith("/v1/users/me/custom-answers", {
      answers: [{ question_key: "@background_check", question_text: "Willing to take a background check?", answer: "Yes" }],
    });
    expect(del).toHaveBeenCalledWith("/v1/users/me/custom-answers/%40drug_test");
  });

  it("a sensitive question is off until turned on, then keeps the user's choices in order", async () => {
    wrap(<MoreAnswersCard />);
    const gender = await screen.findByRole("switch", { name: "Answer Gender for me" });
    expect(gender).not.toBeChecked();
    expect(screen.queryByLabelText("Gender: choice 1")).toBeNull();
    await userEvent.click(gender);
    await userEvent.type(screen.getByLabelText("Gender: choice 1"), "Non-binary");
    await userEvent.type(screen.getByLabelText("Gender: choice 2"), "Decline to answer");
    await userEvent.click(screen.getByRole("button", { name: "Save sensitive answers" }));
    expect(put).toHaveBeenCalledWith("/v1/users/me/application-profile", {
      sensitive_answers: { gender: { on: true, choices: ["Non-binary", "Decline to answer"] } },
    });
  });
});
