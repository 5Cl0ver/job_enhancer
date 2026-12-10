/** The shared kit (spec 061 PR A): each part does its one job. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { Page, Row, RowList, SaveBar, Section, StatusChip, Tile } from "@/components/kit";

describe("Page", () => {
  it("has one title (the serif h1), a line under it and one action", () => {
    render(<Page title="Find" subtitle="Search now, or let a bot look." action={<button>Search</button>} />);
    expect(screen.getByRole("heading", { level: 1, name: "Find" })).toBeInTheDocument();
    expect(screen.getByText("Search now, or let a bot look.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
  });

  it("is one of two widths", () => {
    const { container, rerender } = render(<Page title="A" width="read" />);
    expect(container.firstChild).toHaveClass("max-w-3xl");
    rerender(<Page title="A" />);
    expect(container.firstChild).toHaveClass("max-w-6xl");
  });
});

describe("Section", () => {
  it("is labelled, with its action beside the label", () => {
    render(
      <Section label="Needs you" action={<a href="/x">See all</a>}>
        <p>body</p>
      </Section>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Needs you" })).toHaveClass("uppercase");
    expect(screen.getByRole("link", { name: "See all" })).toBeInTheDocument();
  });
});

describe("Row", () => {
  it("opens its page when it has one; otherwise it's plain", () => {
    render(
      <MemoryRouter>
        <RowList>
          <Row to="/jobs" title="Every job you saved" detail="By stage and folder." />
          <Row title="Plain" trailing={<span>3</span>} />
        </RowList>
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: /Every job you saved/ })).toHaveAttribute("href", "/jobs");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("Plain").closest("a")).toBeNull();
  });
});

describe("StatusChip", () => {
  it("colours by meaning, or by what a stage means", () => {
    render(
      <>
        <StatusChip tone="needs">Needs you</StatusChip>
        <StatusChip stage="Offer accepted" />
        <StatusChip stage="Rejected" />
      </>,
    );
    expect(screen.getByText("Needs you")).toHaveClass("bg-needs-soft", "text-needs");
    expect(screen.getByText("Offer accepted")).toHaveClass("bg-done-soft", "text-done");
    expect(screen.getByText("Rejected")).toHaveClass("bg-problem-soft", "text-problem");
  });
});

describe("SaveBar", () => {
  it("shows only when something changed, and saves or discards", async () => {
    const onSave = vi.fn();
    const onDiscard = vi.fn();
    const { rerender } = render(<SaveBar dirty={false} onSave={onSave} onDiscard={onDiscard} />);
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).toBeNull();
    rerender(<SaveBar dirty onSave={onSave} onDiscard={onDiscard} />);
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  it("keeps what was typed and says why a save failed", () => {
    render(<SaveBar dirty error="Couldn't save. Try again." onSave={() => {}} onDiscard={() => {}} />);
    expect(screen.getByText("Couldn't save. Try again.")).toBeInTheDocument();
  });
});

describe("Tile", () => {
  it("names the file and its fit; an empty one is dashed", () => {
    const { container } = render(
      <>
        <Tile kind="Résumé" name="Support résumé" detail="91% fit" tone="done" />
        <Tile kind="Cover letter" name="Not added yet" empty />
      </>,
    );
    expect(screen.getByText("91% fit")).toHaveClass("text-done");
    expect(container.querySelectorAll(".border-dashed").length).toBeGreaterThan(0);
  });
});
