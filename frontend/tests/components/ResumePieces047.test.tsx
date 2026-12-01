import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
const del = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    patch: (...a: unknown[]) => patch(...a),
    put: vi.fn(),
    delete: (...a: unknown[]) => del(...a),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { ResumePiecesCard, plainText } from "@/components/settings/ResumePiecesCard";
import type { ResumePiece, ResumePieces } from "@/hooks/useResumePieces";

let n = 0;
function piece(p: Partial<ResumePiece> & Pick<ResumePiece, "kind" | "text">): ResumePiece {
  n += 1;
  return {
    id: `p${n}`,
    section: "EXPERIENCE",
    prefix: "",
    role_ref: null,
    tags: [],
    locked: false,
    default_on: true,
    edited: false,
    in_master: true,
    position: n,
    text_hash: `h${n}`,
    ...p,
  };
}

function sample(): ResumePieces {
  n = 0;
  const role = piece({ kind: "role", text: "**Platform Engineer** · Northwind Labs | 2022 – Present", locked: true });
  return {
    master: { id: "r1", filename: "master.pdf" },
    stale: false,
    pieces: [
      piece({ kind: "header", section: "", text: "# Jordan Vale\nSpringfield, IL · jordan@example.com", locked: true }),
      piece({ kind: "skills_row", section: "SKILLS", text: "**Languages:** Python, SQL" }),
      role,
      piece({
        kind: "bullet",
        prefix: "- ",
        role_ref: role.text_hash,
        text: "Moved 40 services to Kubernetes.",
        tags: ["kubernetes", "aws"],
      }),
      piece({ kind: "bullet", prefix: "- ", role_ref: role.text_hash, text: "Cut deploy time 60%." }),
    ],
  };
}

let data: ResumePieces;

beforeEach(() => {
  vi.clearAllMocks();
  data = sample();
  get.mockImplementation(() => Promise.resolve(data));
  patch.mockImplementation(() => Promise.resolve(data));
  post.mockImplementation(() => Promise.resolve({ ...data, stale: false }));
  del.mockImplementation(() => Promise.resolve(data));
});

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ResumePiecesCard />
    </QueryClientProvider>,
  );
}

async function openSection(name: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByText(name));
  return { user, list: screen.getByRole("list", { name: name.toUpperCase() }) };
}

describe("ResumePiecesCard (047 A)", () => {
  it("asks for a master résumé first", async () => {
    data = { master: null, stale: false, pieces: [] };
    renderIt();
    expect(await screen.findByText("Add your master résumé above first.")).toBeInTheDocument();
  });

  it("groups pieces by section and locks the facts", async () => {
    renderIt();
    expect(await screen.findByText(/Jordan Vale/)).toBeInTheDocument();
    expect(screen.getByText("experience")).toBeInTheDocument();
    expect(screen.getByText("skills")).toBeInTheDocument();
    const { list } = await openSection("experience");
    const role = within(list).getByText("Platform Engineer · Northwind Labs | 2022 – Present");
    expect(within(role.closest("li")!).getByLabelText("locked")).toBeInTheDocument();
    // A fact has no edit button; a bullet does.
    expect(within(list).queryByRole("button", { name: /Edit: Platform Engineer/ })).toBeNull();
    expect(within(list).getByRole("button", { name: "Edit: Moved 40 services to Kubernetes." })).toBeInTheDocument();
  });

  it("removes and adds skill chips", async () => {
    renderIt();
    const { user, list } = await openSection("experience");
    await user.click(within(list).getByRole("button", { name: "Remove aws" }));
    expect(patch).toHaveBeenCalledWith("/v1/resume-pieces/p4", { tags: ["kubernetes"] });

    const chips = within(list).getAllByRole("button", { name: /Skill/ });
    await user.click(chips[0]);
    await user.type(within(list).getByLabelText("New skill"), "Terraform{Enter}");
    expect(patch).toHaveBeenLastCalledWith("/v1/resume-pieces/p4", { tags: ["kubernetes", "aws", "Terraform"] });
  });

  it("edits a bullet's text and moves it inside its job", async () => {
    renderIt();
    const { user, list } = await openSection("experience");
    await user.click(within(list).getByRole("button", { name: "Edit: Cut deploy time 60%." }));
    const box = within(list).getByLabelText("Edit bullet");
    await user.clear(box);
    await user.type(box, "Cut deploy time by 60%.");
    await user.click(within(list).getByRole("button", { name: "Save" }));
    expect(patch).toHaveBeenCalledWith("/v1/resume-pieces/p5", { text: "Cut deploy time by 60%." });

    // The first bullet can't go up, the last can't go down.
    expect(within(list).getByRole("button", { name: "Move up: Moved 40 services to Kubernetes." })).toBeDisabled();
    await user.click(within(list).getByRole("button", { name: "Move down: Moved 40 services to Kubernetes." }));
    expect(patch).toHaveBeenLastCalledWith("/v1/resume-pieces/p4", { move: "down" });
  });

  it("edits a skills row's items and keeps its label", async () => {
    renderIt();
    const { user, list } = await openSection("skills");
    await user.click(within(list).getByRole("button", { name: "Edit: Languages: Python, SQL" }));
    const box = within(list).getByLabelText("Edit skills row");
    expect(box).toHaveValue("Python, SQL");
    await user.type(box, ", Go");
    await user.click(within(list).getByRole("button", { name: "Save" }));
    expect(patch).toHaveBeenCalledWith("/v1/resume-pieces/p3", { text: "**Languages:** Python, SQL, Go" });
  });

  it("turns a piece off and shows the server's reason when refused", async () => {
    patch.mockRejectedValueOnce(new Error("A piece can't be empty. Turn it off instead."));
    renderIt();
    const { user, list } = await openSection("experience");
    await user.click(within(list).getByRole("switch", { name: "Use it: Cut deploy time 60%." }));
    expect(patch).toHaveBeenCalledWith("/v1/resume-pieces/p5", { default_on: false });
    expect(await screen.findByRole("alert")).toHaveTextContent("Turn it off instead.");
  });

  it("offers to read a changed master again", async () => {
    data = { ...sample(), stale: true };
    renderIt();
    expect(await screen.findByText("Your master résumé changed.")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Read it again" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/resume-pieces/import", {}));
  });

  it("says what a read did", async () => {
    post.mockImplementation(() =>
      Promise.resolve({ ...data, result: { added: 2, kept: 5, removed: 1, set_aside: 1 } }),
    );
    renderIt();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Read it again" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Done: 2 new, 1 gone, 1 you changed kept aside.",
    );
  });

  it("keeps a changed piece that left the master until you remove it", async () => {
    data.pieces.push(
      piece({ kind: "bullet", prefix: "- ", text: "Ran the on-call rotation.", edited: true, in_master: false }),
    );
    renderIt();
    const { user, list } = await openSection("experience");
    const row = within(list).getByText("Ran the on-call rotation.").closest("li")!;
    expect(within(row).getByText("Not in your master anymore")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /Edit:/ })).toBeNull();
    await user.click(within(row).getByRole("button", { name: "Remove: Ran the on-call rotation." }));
    expect(del).toHaveBeenCalledWith("/v1/resume-pieces/p6");
  });

  it("strips Markdown marks for reading", () => {
    expect(plainText("# Jordan\n> Engineer\n**Bold** and *it*")).toBe("Jordan\nEngineer\nBold and it");
  });
});
