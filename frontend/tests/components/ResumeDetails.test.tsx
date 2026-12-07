import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const put = vi.fn();
const post = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
    put: (...args: unknown[]) => put(...args),
    patch: vi.fn(),
    delete: vi.fn(),
    getBlob: vi.fn().mockResolvedValue(new Blob(["%PDF"], { type: "application/pdf" })),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { ResumeDetailsCard } from "@/components/autofill/ResumeDetailsCard";
import { JobResumePicker } from "@/components/jobs/JobResumePicker";
import { SavedAnswersCard } from "@/components/settings/SavedAnswersCard";

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>{ui}</QueryClientProvider>
    </MemoryRouter>,
  );
}

const RESUMES = [
  { id: "r1", filename: "wren.pdf", is_active: true },
  { id: "r2", filename: "wren-data.pdf", is_active: false },
];
const DETAILS = {
  resume_id: "r1",
  filename: "wren.pdf",
  read: true,
  work: [{ title: "Data Analyst", company: "Tidewell Labs", location: "Harborview, OR", start_month: 3, start_year: 2023, end_month: null, end_year: null, current: true, description: "Dashboards" }],
  education: [],
  skills: ["SQL", "Python"],
  certifications: [],
  websites: ["https://github.com/wren"],
};

beforeEach(() => {
  get.mockReset();
  put.mockReset().mockImplementation((_url: string, body: object) => Promise.resolve({ ...DETAILS, ...body }));
  post.mockReset().mockResolvedValue(DETAILS);
});

describe("Your résumé details", () => {
  it("shows what was read, asks to check it, and saves corrections", async () => {
    get.mockImplementation((url: string) => Promise.resolve(url === "/v1/ai/resumes" ? RESUMES : DETAILS));
    wrap(<ResumeDetailsCard />);
    expect(await screen.findByText(/Check these: read from your résumé/)).toBeInTheDocument();
    const title = screen.getByLabelText("Job 1 title");
    expect(title).toHaveValue("Data Analyst");
    await userEvent.clear(title);
    await userEvent.type(title, "Senior Data Analyst");
    await userEvent.type(screen.getByLabelText("Skills"), "\nLooker");
    await userEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(put).toHaveBeenCalledWith(
      "/v1/autofill/resumes/r1/details",
      expect.objectContaining({
        skills: ["SQL", "Python", "Looker"],
        work: [expect.objectContaining({ title: "Senior Data Analyst", company: "Tidewell Labs" })],
      }),
    );
  });

  // Spec 056 D1: typed and saved with no Tab; a date that can't be saved says so.
  it("a month and year typed then saved straight away (no Tab) are what's sent", async () => {
    get.mockImplementation((url: string) => Promise.resolve(url === "/v1/ai/resumes" ? RESUMES : { ...DETAILS, work: [{ ...DETAILS.work[0], current: false }] }));
    wrap(<ResumeDetailsCard />);
    await userEvent.type(await screen.findByLabelText("Job 1 end month"), "Feb");
    await userEvent.type(screen.getByLabelText("Job 1 end year"), "2025");
    expect(screen.getByRole("status")).toHaveTextContent("aren't saved yet");
    await userEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(put).toHaveBeenCalledWith(
      "/v1/autofill/resumes/r1/details",
      expect.objectContaining({ work: [expect.objectContaining({ end_month: 2, end_year: 2025 })] }),
    );
    expect(await screen.findByRole("button", { name: "Saved" })).toBeInTheDocument();
  });

  it("a month or year that can't be saved stays in red with why, and Save says to fix it", async () => {
    get.mockImplementation((url: string) => Promise.resolve(url === "/v1/ai/resumes" ? RESUMES : DETAILS));
    wrap(<ResumeDetailsCard />);
    const month = await screen.findByLabelText("Job 1 start month");
    await userEvent.clear(month);
    await userEvent.type(month, "13");
    const year = screen.getByLabelText("Job 1 start year");
    await userEvent.clear(year);
    await userEvent.type(year, "23");
    await userEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(put).not.toHaveBeenCalled();
    expect(month).toHaveValue("13");
    expect(month).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Start month: A month is 1 to 12.")).toBeInTheDocument();
    expect(screen.getByText("Start year: Type the year with 4 numbers, like 2023.")).toBeInTheDocument();
    expect(screen.getByText("Not saved: fix the 2 dates in red first.")).toBeInTheDocument();
  });

  it("an unread résumé says so, and Read my résumé reads it", async () => {
    get.mockImplementation((url: string) =>
      Promise.resolve(url === "/v1/ai/resumes" ? RESUMES : { ...DETAILS, read: false, work: [], skills: [], websites: [] }),
    );
    wrap(<ResumeDetailsCard />);
    expect(await screen.findByText(/hasn't been read yet/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Read my résumé" }));
    expect(post).toHaveBeenCalledWith("/v1/autofill/resumes/r1/read", undefined);
  });
});

describe("Résumé for this job", () => {
  it("picks the résumé Job Catcher uses for one saved job", async () => {
    get.mockImplementation((url: string) =>
      Promise.resolve(
        url === "/v1/ai/resumes"
          ? RESUMES
          : [{ id: "sj1", job_listing_id: "l1", resume_id: null, job_listing: { title: "Analyst", company: "Kelso" } }],
      ),
    );
    put.mockResolvedValue(undefined);
    wrap(<JobResumePicker jobListingId="l1" />);
    const pick = await screen.findByLabelText("Résumé for this job");
    await userEvent.selectOptions(pick, "r2");
    expect(put).toHaveBeenCalledWith("/v1/saved-jobs/sj1/resume", { resume_id: "r2", usual: false });
  });

  it("views the résumé for this job right there: the picked one, else your usual one", async () => {
    let chosen: string | null = null;
    get.mockImplementation((url: string) =>
      Promise.resolve(
        url === "/v1/ai/resumes"
          ? RESUMES
          : [{ id: "sj1", job_listing_id: "l1", resume_id: chosen, job_listing: { title: "Analyst", company: "Kelso" } }],
      ),
    );
    const { unmount } = wrap(<JobResumePicker jobListingId="l1" />);
    expect(await screen.findByRole("button", { name: "View wren.pdf" })).toBeInTheDocument();
    unmount();
    chosen = "r2";
    wrap(<JobResumePicker jobListingId="l1" />);
    await userEvent.click(await screen.findByRole("button", { name: "View wren-data.pdf" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("wren-data.pdf");
  });
});

describe("Answers for every site", () => {
  it("labels an answer learned for a kind of box", async () => {
    get.mockResolvedValue([{ question_key: "@preferred_name", question_text: "Preferred First Name", answer: "Ren" }]);
    wrap(<SavedAnswersCard />);
    expect(await screen.findByText("Every site: every preferred name box")).toBeInTheDocument();
  });
});
