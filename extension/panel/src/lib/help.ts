// The words in Job Catcher's ⓘ bubbles (spec 019). Same shape and tone as the
// app's frontend/src/lib/help.ts: what it is, why it helps, what it needs.
export interface Help {
  title: string;
  what: string;
  why: string;
  needs?: string;
}

export const HELP = {
  superAutofill: {
    title: "Super autofill",
    what: "After your first Autofill press, every next page of the same application fills by itself.",
    why: "Long applications (Workday, for example) go page after page without pressing each time.",
    needs: "Nothing. It never submits: you always press Submit yourself.",
  },
  stepMode: {
    title: "Moving through pages",
    what: "One page at a time: Job Catcher fills a page, then shows a Next page button when the page is ready; nothing moves until you press it. The whole application: Job Catcher presses Next for you and stops at the review page.",
    why: "Long applications have many pages. Choose whether you press Next yourself or let Job Catcher go up to the review page.",
    needs: "The whole application needs Super autofill on. Either way it never presses Submit, Apply or Send, never agrees, signs or certifies anything, never signs in or creates an account. It stops whenever a question needs you, you're working on the page, or the page shows an error.",
  },
  pointAtBox: {
    title: "Teach a box",
    what: "Click any box on the page to see what Job Catcher thinks it is, and fix or teach the answer.",
    why: "Fix a box once and every application after fills it right.",
  },
  savePage: {
    title: "Save this page for testing",
    what: "Sends a copy of this page's form to Job Enhancer's owner, so fixes are tested on the real page.",
    why: "A fix that works on a made-up page can still fail on the real one.",
    needs: "Your name, email, phone, address, jobs, schools, saved answers and letter are taken out first, and your self-ID and work-permit choices aren't kept. You see it all before you send. The copy is tied to your account and kept until the owner deletes it.",
  },
  writeForJob: {
    title: "Write for this job",
    what: "A cover letter or résumé written for this one job.",
    why: "Tailored documents get more replies than one general version.",
    needs: "My Claude: your own Claude account. The free writer is paused for now.",
  },
} satisfies Record<string, Help>;

export type HelpKey = keyof typeof HELP;
