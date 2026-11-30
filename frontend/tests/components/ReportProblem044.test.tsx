// Spec 044: anyone reports a problem from the app; a saved description shows
// without a leading literal "\n"; the stage chip agrees with the board.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const post = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: vi.fn(),
    post: (...args: unknown[]) => post(...args),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { ReportProblemDialog } from "@/components/bugs/ReportProblem";
import { shownStage } from "@/lib/boardFilter";
import { cardClickOpens } from "@/lib/cardClick";
import { cleanDescription, savedWhen } from "@/lib/utils";

beforeEach(() => post.mockReset());

function renderDialog() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/jobs?folder=c1"]}>
        <ReportProblemDialog open onOpenChange={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Report a problem", () => {
  it("sends what happened with the page's path, never its query", async () => {
    post.mockResolvedValue({ sent: true });
    renderDialog();
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByLabelText("What happened?"), "The board didn't load");
    await userEvent.click(send);
    expect(await screen.findByText(/Sent. Thank you/)).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith(
      "/v1/bugs/report",
      expect.objectContaining({ what: "The board didn't load", section: "app", place: "/jobs" }),
    );
  });
});

describe("small display fixes", () => {
  it("drops a leading literal \\n from a description", () => {
    expect(cleanDescription("\\nWhat You'll Do\nBuild")).toBe("What You'll Do\nBuild");
    expect(cleanDescription("  \\n\\n Hello ")).toBe("Hello");
    expect(cleanDescription(null)).toBe("");
  });

  it("says when a job was saved or applied", () => {
    expect(savedWhen({ created_at: "2026-11-12T09:00:00Z", applied_at: null })).toBe("Saved Nov 12");
    expect(savedWhen({ created_at: "2026-11-12T09:00:00Z", applied_at: "2026-11-20T09:00:00Z" })).toBe(
      "Applied Nov 20",
    );
    expect(savedWhen({})).toBe("");
  });

  it("a job with no stage shows the board's first stage, never Contact Further", () => {
    const stages = [
      { id: "cf", name: "Contact Further" },
      { id: "i", name: "Interested" },
      { id: "a", name: "Applied" },
    ];
    expect(shownStage(stages, null)?.name).toBe("Interested");
    expect(shownStage(stages, "a")?.name).toBe("Applied");
  });
});

describe("a click on a job card", () => {
  it("opens it from the card, never from its controls, a selection or a dialog it opened", () => {
    const card = document.createElement("div");
    card.innerHTML = "<p>Springfield</p><button>Apply Now</button>";
    const dialog = document.createElement("div"); // a portal: elsewhere on the page
    dialog.innerHTML = "<p>Did you apply?</p>";
    document.body.append(card, dialog);
    expect(cardClickOpens(card, card.querySelector("p"))).toBe(true);
    expect(cardClickOpens(card, card.querySelector("button"))).toBe(false);
    expect(cardClickOpens(card, card.querySelector("p"), "Springfield")).toBe(false);
    expect(cardClickOpens(card, dialog.querySelector("p"))).toBe(false);
    card.remove();
    dialog.remove();
  });
});
