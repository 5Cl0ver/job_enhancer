import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const put = vi.fn();
const del = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    put: (...a: unknown[]) => put(...a),
    delete: (...a: unknown[]) => del(...a),
  },
  ApiError: class extends Error {},
}));

import { WorkExperienceCard } from "@/components/admin/WorkExperienceCard";
import { WorkFollowUpsCard } from "@/components/autofill/WorkFollowUpsCard";

function renderIt(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  get.mockReset();
  put.mockReset();
  del.mockReset();
});

describe("Work experience (085 C)", () => {
  it("admin: off by default; Pilot shows the user ids box", async () => {
    get.mockResolvedValue({ setting: { mode: "off", pilot_users: [] } });
    put.mockResolvedValue({ setting: { mode: "pilot", pilot_users: [] } });
    renderIt(<WorkExperienceCard />);
    expect(await screen.findByRole("radio", { name: "Off" })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByLabelText("Work experience pilot user ids")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Pilot" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/v1/admin/work-experience", { mode: "pilot" }));
    expect(await screen.findByLabelText("Work experience pilot user ids")).toBeInTheDocument();
  });

  it("the answers kept per past job: nothing shown until one is kept", async () => {
    get.mockResolvedValue([]);
    const { container } = renderIt(<WorkFollowUpsCard />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/autofill/work-follow-ups"));
    expect(container).toBeEmptyDOMElement();
  });

  it("an answer is changed for its job only; Forget asks again", async () => {
    const row = { id: "w1", job_key: "quillstone|support analyst|2020", job_label: "Support Analyst at Quillstone", answers: { reason_leaving: "Moved" }, updated_at: null };
    get.mockResolvedValue([row]);
    put.mockResolvedValue({ ...row, answers: { reason_leaving: "Contract ended" } });
    del.mockResolvedValue(undefined);
    renderIt(<WorkFollowUpsCard />);
    expect(await screen.findByText("Support Analyst at Quillstone")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Reason for leaving"), { target: { value: "Contract ended" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith("/v1/autofill/work-follow-ups", {
        job_key: row.job_key,
        job_label: row.job_label,
        answers: { reason_leaving: "Contract ended", supervisor: "", supervisor_phone: "", may_contact: "" },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Forget, ask me again" }));
    await waitFor(() => expect(del).toHaveBeenCalledWith("/v1/autofill/work-follow-ups/w1"));
  });

  it("May we contact keeps the user's own choice (N/A is never turned into No, and never blocks Save)", async () => {
    const row = { id: "w2", job_key: "tidewell|help desk intern|2019", job_label: "Help Desk Intern at Tidewell", answers: { may_contact: "N/A" }, updated_at: null };
    get.mockResolvedValue([row]);
    put.mockResolvedValue({ ...row, answers: { reason_leaving: "Internship ended", may_contact: "N/A" } });
    renderIt(<WorkFollowUpsCard />);
    expect(await screen.findByLabelText("May we contact")).toHaveValue("N/A");
    fireEvent.change(screen.getByLabelText("Reason for leaving"), { target: { value: "Internship ended" } });
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith("/v1/autofill/work-follow-ups", {
        job_key: row.job_key,
        job_label: row.job_label,
        answers: { reason_leaving: "Internship ended", supervisor: "", supervisor_phone: "", may_contact: "N/A" },
      }),
    );
  });
});
