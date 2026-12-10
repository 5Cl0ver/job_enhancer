import { expect, test, type Locator, type Page } from "@playwright/test";
import { mockApp, twoPagePdf, type MockApi } from "./mockApp";

/**
 * Files reach the app (spec 054 A1, A2), in a real browser with its real
 * file chooser: the box is clicked like a person would, and the chooser the
 * browser opens gets the file. Every failure says so on the page.
 */

const USER = "00000000-0000-4000-8000-000000000001";
const PDF = { name: "Pat_Example_Resume.pdf", mimeType: "application/pdf", buffer: twoPagePdf() };

interface Resume {
  id: string;
  filename: string;
  is_active: boolean;
  created_at: string;
  [k: string]: unknown;
}

function resume(id: string, filename: string): Resume {
  return {
    id,
    user_id: USER,
    filename,
    mime_type: "application/pdf",
    file_size_bytes: 1200,
    is_active: true,
    is_master: false,
    document_id: null,
    uploaded_for_job: false,
    created_at: new Date().toISOString(),
  };
}

/** The résumé API, remembering uploads; the same bytes again = already had. */
function resumeApi(api: MockApi, list: Resume[]) {
  const seen = new Map<string, string>();
  api.on("GET", /^\/v1\/ai\/resumes$/, (r) => r.fulfill({ json: list }));
  api.on("POST", /^\/v1\/ai\/resumes$/, (r) => {
    const body = r.request().postDataBuffer() ?? Buffer.alloc(0);
    const key = body.toString("latin1").replace(/-{2,}[^\r\n]*/g, "");
    const had = seen.get(key);
    if (had) {
      const old = list.find((x) => x.id === had)!;
      return r.fulfill({ status: 201, json: { ...old, already_had: true } });
    }
    const made = resume(`00000000-0000-4000-8000-${String(list.length + 10).padStart(12, "0")}`, PDF.name);
    seen.set(key, made.id);
    list.unshift(made);
    return r.fulfill({ status: 201, json: made });
  });
}

/** The new file's row in Me › Résumés. */
const listed = (page: Page) => page.getByRole("main").getByRole("listitem").filter({ hasText: PDF.name });

/** One of the job page's two file boxes. */
/** Click the box, answer the browser's own file chooser. */
async function choose(page: Page, box: Locator, file = PDF) {
  const chooser = page.waitForEvent("filechooser");
  await box.click();
  await (await chooser).setFiles(file);
}

test.describe("Me › Résumés (A1)", () => {
  test("a 2-page PDF picked in the file chooser is added to the list", async ({ page }) => {
    const api = await mockApp(page);
    resumeApi(api, []);
    await page.goto("/me/resumes");
    await choose(page, page.getByText("Drop your résumé here or click to browse"));
    await expect(page.getByText("Résumé added")).toBeVisible();
    await expect(listed(page)).toBeVisible();
    expect(api.calls.filter((c) => c === "POST /v1/ai/resumes")).toHaveLength(1);
  });

  test("the same file twice says it's already there", async ({ page }) => {
    const api = await mockApp(page);
    resumeApi(api, []);
    await page.goto("/me/resumes");
    const box = page.getByText("Drop your résumé here or click to browse");
    await choose(page, box);
    await expect(listed(page)).toBeVisible();
    await choose(page, box);
    await expect(page.getByText("You already have this résumé")).toBeVisible();
    expect(api.calls.filter((c) => c === "POST /v1/ai/resumes")).toHaveLength(2);
  });

  test("a dropped PDF is added", async ({ page }) => {
    const api = await mockApp(page);
    resumeApi(api, []);
    await page.goto("/me/resumes");
    const zone = page.getByText("Drop your résumé here or click to browse");
    await expect(zone).toBeVisible();
    const data = await page.evaluateHandle((bytes) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(bytes)], "Pat_Example_Resume.pdf", { type: "application/pdf" }));
      return dt;
    }, [...PDF.buffer]);
    await zone.dispatchEvent("dragover", { dataTransfer: data });
    await zone.dispatchEvent("drop", { dataTransfer: data });
    await expect(listed(page)).toBeVisible();
  });

  test("from the keyboard: Tab to the box, Enter opens the chooser", async ({ page }) => {
    const api = await mockApp(page);
    resumeApi(api, []);
    await page.goto("/me/resumes");
    await page.getByLabel("Upload résumé").focus();
    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.press("Enter");
    await (await chooser).setFiles(PDF);
    await expect(listed(page)).toBeVisible();
  });

  test("a tool that attaches the file to the box it pressed finds the file box", async ({ page }) => {
    const api = await mockApp(page);
    resumeApi(api, []);
    await page.goto("/me/resumes");
    // The drop zone is the box's label: attaching to it reaches the box.
    await page.getByText("Drop your résumé here or click to browse").setInputFiles(PDF);
    await expect(listed(page)).toBeVisible();
  });

  test("a file the server turns down shows why", async ({ page }) => {
    const api = await mockApp(page);
    api.on("GET", /^\/v1\/ai\/resumes$/, (r) => r.fulfill({ json: [] }));
    api.on("POST", /^\/v1\/ai\/resumes$/, (r) =>
      r.fulfill({ status: 400, json: { detail: "That file isn't a PDF or Word file." } }),
    );
    await page.goto("/me/resumes");
    await choose(page, page.getByText("Drop your résumé here or click to browse"));
    await expect(page.getByText("That file isn't a PDF or Word file.").first()).toBeVisible();
  });

  test("a list that didn't load says so; the upload still says it's in, and Try again shows it", async ({ page }) => {
    const api = await mockApp(page);
    const list: Resume[] = [];
    let fail = true;
    api.on("GET", /^\/v1\/ai\/resumes$/, (r) =>
      fail ? r.fulfill({ status: 500, body: "Internal Server Error" }) : r.fulfill({ json: list }),
    );
    api.on("POST", /^\/v1\/ai\/resumes$/, (r) => {
      const made = resume("00000000-0000-4000-8000-000000000020", PDF.name);
      list.push(made);
      return r.fulfill({ status: 201, json: made });
    });
    await page.goto("/me/resumes");
    await expect(page.getByText("Couldn't load your résumés.")).toBeVisible();
    await choose(page, page.getByText("Drop your résumé here or click to browse"));
    await expect(page.getByText("Résumé added")).toBeVisible();
    // The list's own tries are over (Try again is enabled again), then it can load.
    const again = page.getByRole("button", { name: "Try again" });
    await expect(again).toBeEnabled();
    fail = false;
    await again.click();
    await expect(page.getByText("Couldn't load your résumés.")).toBeHidden();
    await expect(listed(page)).toBeVisible();
  });
});

// ---- A job's own files (A2) ---------------------------------------------------

const LISTING = "00000000-0000-4000-8000-0000000000a1";
const SAVED = "00000000-0000-4000-8000-0000000000b1";

function savedJob(extra: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  return {
    id: SAVED,
    user_id: USER,
    job_listing_id: LISTING,
    collection_id: null,
    pipeline_stage_id: null,
    track_id: null,
    resume_id: null,
    cover_letter_id: null,
    notes: null,
    applied_at: null,
    last_stage_change: now,
    is_archived: false,
    flagged_for_research: false,
    emailed_at: null,
    created_at: now,
    updated_at: now,
    job_listing: {
      id: LISTING,
      external_id: "x1",
      source: "manual",
      title: "Support Technician",
      company: "Northwind Labs",
      location: "Springfield, OR",
      is_remote: false,
      description: "Help people with their computers.",
      salary_min: null,
      salary_max: null,
      salary_period: null,
      currency: null,
      job_type: null,
      apply_url: "https://jobs.example.com/1",
      posted_at: null,
      is_expired: false,
      created_at: now,
    },
    ...extra,
  };
}

async function jobPage(page: Page) {
  const api = await mockApp(page);
  const job = savedJob();
  const resumes: Resume[] = [resume("00000000-0000-4000-8000-000000000030", "Usual_Resume.pdf")];
  const letters: Record<string, unknown>[] = [];
  api.on("GET", /^\/v1\/saved-jobs\/$/, (r) => r.fulfill({ json: [job] }));
  api.on("GET", new RegExp(`^/v1/jobs/${LISTING}$`), (r) => r.fulfill({ json: job.job_listing }));
  api.on("GET", /^\/v1\/ai\/resumes$/, (r) => r.fulfill({ json: resumes }));
  api.on("GET", /^\/v1\/ai\/cover-letters$/, (r) => r.fulfill({ json: letters }));
  return { api, job, resumes, letters };
}

test.describe("A job's own files (A2)", () => {
  test("Résumé for this job: the uploaded file shows and is this job's", async ({ page }) => {
    const { api, job, resumes } = await jobPage(page);
    api.on("POST", /\/resume\/upload$/, (r) => {
      const made = { ...resume("00000000-0000-4000-8000-000000000040", PDF.name), uploaded_for_job: true };
      resumes.unshift(made);
      job.resume_id = made.id;
      return r.fulfill({ status: 201, json: { resume_id: made.id, filename: made.filename } });
    });
    await page.goto(`/jobs/${LISTING}`);
    // The résumé tile's Change opens the full picker (spec 061).
    await page.getByRole("button", { name: "Change" }).first().click();
    const section = page.getByRole("dialog", { name: "Résumé for this job" });
    await choose(page, section.getByText("Upload a file", { exact: true }));
    await expect(section.getByText(`Uploaded ${PDF.name}.`)).toBeVisible();
    await expect(section.getByRole("group", { name: "This job's résumé" })).toContainText(PDF.name);
  });

  test("Cover letter for this job: the uploaded file shows and is this job's", async ({ page }) => {
    const { api, job, letters } = await jobPage(page);
    api.on("POST", /\/cover-letter\/upload$/, (r) => {
      const id = "00000000-0000-4000-8000-000000000050";
      letters.unshift({
        id,
        job_listing_id: LISTING,
        job_title: "Support Technician",
        company: "Northwind Labs",
        created_at: new Date().toISOString(),
        file_name: "Pat_Example_Letter.pdf",
      });
      job.cover_letter_id = id;
      return r.fulfill({ status: 201, json: { id, filename: "Pat_Example_Letter.pdf" } });
    });
    await page.goto(`/jobs/${LISTING}`);
    // The empty letter tile uploads straight away (spec 061).
    await choose(page, page.locator("label").filter({ hasText: "Upload one" }), {
      ...PDF,
      name: "Pat_Example_Letter.pdf",
    });
    // The tile now names it; its Change shows it picked for this job.
    await expect(page.getByRole("button", { name: "View Pat_Example_Letter.pdf" })).toBeVisible();
    await page.getByRole("button", { name: "Change" }).nth(1).click();
    const section = page.getByRole("dialog", { name: "Cover letter for this job" });
    await expect(section.getByRole("combobox", { name: "Cover letter for this job" })).toHaveValue(
      "00000000-0000-4000-8000-000000000050",
    );
  });

  test("an upload that fails says so", async ({ page }) => {
    const { api } = await jobPage(page);
    api.on("POST", /\/resume\/upload$/, (r) =>
      r.fulfill({ status: 400, json: { detail: "That file is empty." } }),
    );
    await page.goto(`/jobs/${LISTING}`);
    await page.getByRole("button", { name: "Change" }).first().click();
    const section = page.getByRole("dialog", { name: "Résumé for this job" });
    await choose(page, section.getByText("Upload a file", { exact: true }));
    await expect(section.getByText("That file is empty.")).toBeVisible();
  });
});
