/**
 * Spec 070 C: Report a problem takes up to 3 screenshots (pasted or picked,
 * PNG/JPEG/WebP, 5 MB each) with thumbnails and remove, and sends them with
 * the report. Invented data only.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const post = vi.fn();
const upload = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: vi.fn(),
    post: (...a: unknown[]) => post(...a),
    upload: (...a: unknown[]) => upload(...a),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { ReportProblemDialog } from "@/components/bugs/ReportProblem";
import { reportShotProblem } from "@/lib/bugs";

const png = (name = "shot.png", size = 2000) => new File([new Uint8Array(size)], name, { type: "image/png" });

function renderDialog() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/welcome"]}>
        <ReportProblemDialog open onOpenChange={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function pick(...files: File[]) {
  fireEvent.change(screen.getByLabelText("Add a screenshot"), { target: { files } });
}

beforeEach(() => {
  post.mockReset();
  upload.mockReset();
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:shot-${++n}`);
  URL.revokeObjectURL = vi.fn();
  Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
});

describe("the rules for a report's pictures", () => {
  it("PNG, JPEG or WebP, at most 5 MB", () => {
    expect(reportShotProblem(png())).toBeNull();
    expect(reportShotProblem(new File(["x"], "a.jpg", { type: "image/jpeg" }))).toBeNull();
    expect(reportShotProblem(new File(["x"], "a.webp", { type: "image/webp" }))).toBeNull();
    expect(reportShotProblem(new File(["x"], "a.gif", { type: "image/gif" }))).toMatch(/only PNG, JPEG or WebP/);
    expect(reportShotProblem(new File(["x"], "a.pdf", { type: "application/pdf" }))).toMatch(/only PNG/);
    expect(reportShotProblem(png("big.png", 5 * 1024 * 1024 + 1))).toMatch(/over 5 MB/);
    expect(reportShotProblem(png("empty.png", 0))).toMatch(/empty/);
  });
});

describe("Report a problem with screenshots", () => {
  it("picked pictures show as thumbnails, each with a remove", async () => {
    renderDialog();
    pick(png("one.png"), png("two.png"));
    const list = screen.getByRole("list", { name: "Screenshots" });
    expect(within(list).getAllByRole("img")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Remove screenshot 1" }));
    expect(within(list).getAllByRole("img")).toHaveLength(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:shot-1");
  });

  it("refuses other types, big files and a fourth picture, saying why", () => {
    renderDialog();
    pick(new File(["x"], "anim.gif", { type: "image/gif" }));
    expect(screen.getByRole("alert")).toHaveTextContent("anim.gif: only PNG, JPEG or WebP pictures.");
    pick(png("huge.png", 6 * 1024 * 1024));
    expect(screen.getByRole("alert")).toHaveTextContent("huge.png: over 5 MB.");
    pick(png("a.png"), png("b.png"), png("c.png"), png("d.png"));
    expect(screen.getByRole("alert")).toHaveTextContent("Up to 3 screenshots.");
    expect(screen.getAllByRole("img")).toHaveLength(3);
    // Full: no more adding.
    expect(screen.queryByLabelText("Add a screenshot")).toBeNull();
    expect(screen.queryByRole("button", { name: /Paste screenshot/ })).toBeNull();
  });

  it("Paste screenshot reads the picture on the clipboard", async () => {
    const shot = new Blob([new Uint8Array(100)], { type: "image/png" });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { read: vi.fn().mockResolvedValue([{ types: ["image/png"], getType: vi.fn().mockResolvedValue(shot) }]) },
    });
    renderDialog();
    await userEvent.click(screen.getByRole("button", { name: /Paste screenshot/ }));
    expect(await screen.findByRole("img", { name: "Screenshot 1" })).toBeInTheDocument();
  });

  it("a browser that can't paste from a button says to press Ctrl+V", async () => {
    renderDialog();
    await userEvent.click(screen.getByRole("button", { name: /Paste screenshot/ }));
    expect(screen.getByRole("alert")).toHaveTextContent(/Ctrl\+V/);
  });

  it("Ctrl+V of a picture in the box adds it", () => {
    renderDialog();
    const box = screen.getByLabelText("What happened?");
    const event = createEvent.paste(box);
    Object.defineProperty(event, "clipboardData", { value: { files: [png("pasted.png")] } });
    fireEvent(box, event);
    expect(screen.getByRole("img", { name: "Screenshot 1" })).toBeInTheDocument();
  });

  it("sends the report, then each picture to it; one that fails says so", async () => {
    post.mockResolvedValue({ sent: true, id: "rep-1" });
    upload.mockResolvedValueOnce({ id: "s1", size: 2000 }).mockRejectedValueOnce(new Error("A screenshot must be under 5 MB."));
    renderDialog();
    await userEvent.type(screen.getByLabelText("What happened?"), "Upload did nothing");
    pick(png("one.png"), png("two.png"));
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/Sent. Thank you/)).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith("/v1/bugs/report", expect.objectContaining({ what: "Upload did nothing", place: "/welcome" }));
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls[0][0]).toBe("/v1/bugs/report/rep-1/shots");
    expect((upload.mock.calls[0][1] as File).name).toBe("one.png");
    expect(screen.getByRole("alert")).toHaveTextContent("1 picture didn't go: A screenshot must be under 5 MB.");
  });

  it("without pictures, it sends just the words as before", async () => {
    post.mockResolvedValue({ sent: true, id: "rep-2" });
    renderDialog();
    await userEvent.type(screen.getByLabelText("What happened?"), "Board didn't load");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/Sent. Thank you/)).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
