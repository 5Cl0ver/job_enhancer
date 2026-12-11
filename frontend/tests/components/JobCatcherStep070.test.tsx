/**
 * Spec 070 C: a Job Catcher in this browser ticks Getting started, but the
 * Welcome's step 3 says "Connected" only when it's connected to this account
 * (the tester's copy was signed in to an older account). Invented data only.
 */
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { Onboarding } from "@/hooks/useOnboarding";

let onboarding: Onboarding;
vi.mock("@/hooks/useOnboarding", () => ({ useOnboarding: () => ({ data: onboarding }) }));
vi.mock("@/hooks/useJobCatcher", () => ({ useJobCatcherRelease: () => ({ data: { version: "0.67.0" } }) }));
vi.mock("@/hooks/useIsPhone", () => ({ useIsPhone: () => false }));

import { JobCatcherStep } from "@/components/onboarding/JobCatcherStep";

function state(item: Onboarding["items"][number]): Onboarding {
  return {
    welcome: { step: 3, done: false },
    checklist_hidden: false,
    items: [item],
    required_done: item.done ? 1 : 0,
    required_total: 1,
  };
}

describe("Welcome step 3: Connected means this account", () => {
  it("a copy only seen in this browser isn't Connected", () => {
    onboarding = state({ key: "job_catcher", done: true, required: true, here: true });
    render(
      <MemoryRouter>
        <JobCatcherStep onFinish={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/Connected ✓/)).toBeNull();
  });

  it("one the server knows on this account is", () => {
    onboarding = state({ key: "job_catcher", done: true, required: true });
    render(
      <MemoryRouter>
        <JobCatcherStep onFinish={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Connected ✓/)).toBeInTheDocument();
  });
});
