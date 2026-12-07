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
    expect(screen.getByRole("link", { name: "Back to Job Catcher" })).toHaveAttribute("href", "/me/job-catcher");
  });
});
