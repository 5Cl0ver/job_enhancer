import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import JobCatcherPrivacyPage from "@/routes/JobCatcherPrivacyPage";

describe("Job Catcher privacy page (spec 057)", () => {
  it("says, in plain words, what's read, what's sent, never sold, and no site passwords", () => {
    render(
      <MemoryRouter>
        <JobCatcherPrivacyPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1, name: /Job Catcher privacy/ })).toBeInTheDocument();
    for (const h of ["What Job Catcher reads on a page", "What it sends, and where", "Passwords", "Who else sees it", "Your control"]) {
      expect(screen.getByRole("heading", { level: 2, name: h })).toBeInTheDocument();
    }
    const text = document.body.textContent || "";
    expect(text).toContain("never sold");
    expect(text).toContain("never reads, sends or keeps the passwords you type on other sites");
    expect(text).toContain("Limited Use requirements");
    // Runs the user starts send more, and say so (review of #162).
    expect(text).toContain("any open tab that looks like a job posting is sent whole");
    expect(text).toContain("each box's question with its current value and choices (including what you typed)");
    expect(text).toContain("photos included, is passed to that AI");
    expect(text).toContain("the job listings they find");
    expect(text).toContain("company apply-page link");
    // Shared meaning votes (072 D4): what goes, what never does, and where to turn it off.
    expect(text).toContain("a fingerprint of the question (a one-way hash, never its words or choices)");
    expect(text).toContain("never what you typed");
    expect(text).toContain("Turn it off in Job Catcher's Settings");
    expect(screen.getByRole("link", { name: "Back to Job Catcher" })).toHaveAttribute("href", "/me/job-catcher");
  });
});
