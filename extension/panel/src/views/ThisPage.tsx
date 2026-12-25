// "This page": what Job Catcher can do on the tab beside it. One clear main
// action per kind of page: fill an application, save a posting, sync Indeed.
import * as React from "react";
import { ExternalLink, FileText, MousePointerClick, RefreshCw, Save } from "lucide-react";
import { Alert, Badge, Button, Card, Field, Input, Label, Muted, SectionTitle, Select, Textarea } from "@/ui";
import { filesLabel, findDuplicate, samePosting, type SavedJob } from "@/lib/context";
import { appUrl, send, targetTab, type Reply } from "@/lib/chrome";
import { PRESS_SAYS, pressSays, retryOnce } from "@/lib/press";
import { usePageJob } from "@/lib/pageJob";
import { jobName, useJobSuggestion } from "@/lib/suggestion";
import { usePanel } from "@/lib/store";
import { extractJobFromPage } from "@/lib/extractPage.js";
import { expandMore } from "../../../src/extract/expand.js";
import { tidyPageJob } from "../../../src/extract/index.js";
import { isGoogleSearch } from "../../../src/extract/google.js";
import { payLine } from "@/lib/pay";
import { useSaveFolders, type Folder } from "@/lib/folders";
import { draftFrom, payloadFrom, workplaceOfRead, workplaceSays, workplaceShown, type Draft, type ReadJob, type Workplace } from "@/lib/saveJob";
import { workdayAddress } from "../../../src/autofill/track.js";
import { isSignIn } from "../../../src/tabJob.js";
import { Apply, JobLinks } from "@/views/Apply";
import { useWorkChoice } from "@/views/WorkChoice";
import { Trouble } from "@/views/Trouble";
import { Point, startPointing } from "@/views/Point";

export function ThisPage({ onWrite }: { onWrite: (jobListingId: string | null, ownLetter?: boolean) => void }) {
  const { tab, fill, saved } = usePanel();
  const ctx = tab.ctx;
  const { match, hidden, choices, notThisJob, linkAgain, savedHere, confirmJob } = usePageJob();
  const { suggestion, loadedFor } = useJobSuggestion();
  const work = useWorkChoice();
  // Whether this page is a saved job is known only once My Jobs has loaded
  // (spec 053): until then nothing that depends on it shows above Autofill,
  // so a block appearing then going ("Not saved yet?") never moves the
  // button from under the cursor onto "Look again".
  const known = saved.loaded || !!saved.error;
  // Buttons keep their place (spec 044): once the fill card shows on a page,
  // where it sits and whether Save is folded stay put. A press, or the lists
  // changing under it, never moves Autofill from under the cursor.
  const placed = React.useRef<{ url: string; matched: boolean; top: boolean; compact: boolean } | null>(null);

  if (ctx.kind === "none") return <Elsewhere />;
  if (ctx.kind === "indeed-myjobs") return <IndeedSync key={tab.url} />;

  // Autofill is offered on EVERY page with a form, whatever its address
  // (spec 016): first when it's an application or a fill is under way,
  // under "Save this job" for any other form.
  const p = fill.presence;
  const working =
    fill.entries.length + fill.needYou.length > 0 ||
    Object.keys(fill.pending.profile).length > 0 ||
    Object.keys(fill.pending.fields || {}).length > 0 ||
    !!p?.status;
  const applying = ctx.kind === "application" || !!p?.app || working;
  const apply = (applying || p?.form) && (
    // Its own per tab (089): a press or a note from another tab never shows here.
    <Apply key={`apply:${tab.id}`} site={ctx.site} isApplication={applying} autoTracked={ctx.kind === "application" && ctx.autoTracked} match={match} onNotThis={notThisJob} onWrite={onWrite} />
  );
  // A Workday job or application that isn't saved yet (spec 034): the panel
  // reads it by itself and offers Save / Save & apply / Save & track.
  const workday = !match ? workdayAddress(tab.url) : null;
  const workdayJob = !!workday?.posting;
  let place = { top: applying, compact: applying || !!match || fill.entries.length > 0 || workdayJob };
  if (apply) {
    // Kept for the page (no jumping while it fills) — unless its saved job is
    // found after the first look: then it is placed as a saved job's page.
    if (placed.current?.url !== tab.url || placed.current.matched !== !!match) placed.current = { url: tab.url, matched: !!match, ...place };
    place = placed.current;
  }
  // An application no saved job is surely (spec 053): ask which, before any
  // résumé goes in (the background holds the file boxes until then). Never
  // on a sign-in site (login.icims.com, 080 B6): it's no job page.
  // 091 FR-601: ONE job question. With the work switch on, the fill card's
  // own "Which job is this for?" asks it (and its answer is the page's);
  // this older card shows only while that switch is off.
  const askJob = known && work.loaded === true && !work.on && !match && !suggestion && loadedFor === tab.url && (ctx.kind === "application" || !!p?.app) && saved.jobs.length > 0 && !isSignIn(tab.url);
  // "Is this <job>?" Yes is also the one tap for its résumé (085 C, the
  // work_experience switch on; refused by the background when it's off).
  const whichYes = async (id: string) => {
    const r = await confirmJob(id);
    if (r.ok && tab.id != null) await send({ type: "confirmWorkChoice", tabId: tab.id, jobId: id }).catch(() => null);
    return r;
  };
  return (
    <div className="flex flex-col gap-3">
      {known && !match && <Suggested />}
      {/* Its own key: two siblings with one key (SaveJob's is the address) leave a stale card. */}
      {askJob && <WhichJob key={`which:${tab.url}`} choices={choices} onYes={whichYes} onNo={notThisJob} />}
      {fill.pick && <Point pick={fill.pick} />}
      {known && workdayJob && !workday?.apply && <WorkdayJob key={`workday:${tab.url}`} apply={false} onSaved={savedHere} />}
      {place.top && apply}
      {workdayJob && workday?.apply && <WorkdayJob key={`workday:${tab.url}`} apply onSaved={savedHere} />}
      {/* Linked to a saved job and no form to fill: say which, with its links. */}
      {!place.top && !apply && match && (
        <Card className="flex flex-col gap-1">
          <span className="text-[13px] text-quiet">In My Jobs</span>
          <SectionTitle>{match.title}</SectionTitle>
          <Muted>{match.company}</Muted>
          <JobLinks match={match} onNotThis={notThisJob} />
        </Card>
      )}
      {/* A fresh card per page: nothing carries over from the last one. Always
          there: a page linked to a saved job can still be saved as its own. */}
      {/* Per load (074): after a reload a saved job's page shows "Update this job", never the last load's "Save this job" card and its "Saved:". */}
      <SaveJob key={`${tab.url}#${tab.loads}`} compact={place.compact} site={ctx.site} match={match} onSaved={savedHere} />
      {hidden.length > 0 && <Unlinked jobs={hidden} onLink={linkAgain} />}
      {!place.top && (apply || <NoForm known={!!p} />)}
    </div>
  );
}

/**
 * The job an Apply press suggests here (spec 040), on the pages after it
 * that name no saved job: one plain line; Fill offers its files or the
 * usual ones, for each press. Once, on the first page naming its posting:
 * "Is this the application for <job>?" — Yes only saves the job's link.
 */
function Suggested() {
  const { tab, reloadSaved } = usePanel();
  const { suggestion, refresh } = useJobSuggestion();
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState("");
  if (!suggestion || tab.id == null) return null;
  const answer = async (yes: boolean) => {
    setBusy(true);
    setNote("");
    const r = (await send({ type: "answerLanding", tabId: tab.id, yes, page: suggestion.page })) as { ok?: boolean; refused?: boolean; linkFailed?: boolean } | null;
    setBusy(false);
    if (r?.ok) {
      if (r.linkFailed) setNote("Couldn't save the job's link. Filling still works.");
      else if (yes) reloadSaved?.();
    } else if (r?.refused) setNote("The page changed. Asking about this page.");
    else setNote("Couldn't save that. Try again.");
    refresh();
  };
  return (
    <Card className="flex flex-col gap-1.5" aria-live="polite">
      <Muted>
        You pressed Apply on <strong className="text-foreground">{jobName(suggestion)}</strong>.
      </Muted>
      {suggestion.ask && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby="landing-question">
          <span id="landing-question" className="min-w-0 flex-1 text-sm">
            Is this the application for <strong>{suggestion.title}</strong>?
          </span>
          <Button size="sm" disabled={busy} onClick={() => answer(true)}>
            Yes
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => answer(false)}>
            No
          </Button>
        </div>
      )}
      {note && <span className="text-xs text-destructive">{note}</span>}
    </Card>
  );
}

/**
 * "Which job is this?" (spec 053): on an application no saved job is surely,
 * the likely ones ("Is this <job>?"), any other saved job, or none of them
 * (the usual résumé, on purpose). Until then no résumé or letter goes in.
 */
function WhichJob({
  choices,
  onYes,
  onNo,
}: {
  choices: SavedJob[];
  onYes: (id: string) => Promise<{ ok: boolean }>;
  onNo: (id: string) => Promise<void>;
}) {
  const { tab, saved, reloadSaved, refreshTab } = usePanel();
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [other, setOther] = React.useState("");
  // The list as the page shows it (089): a pick that reached the list but
  // not its change event still counts.
  const list = React.useRef<HTMLSelectElement>(null);
  // A résumé already chosen for this page (Change, or "use my usual"): no question.
  const [chosen, setChosen] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    let live = true;
    if (tab.id == null) return;
    const load = () => send({ type: "getResumeChoice", tabId: tab.id }).then((r) => live && setChosen(!!r?.choice));
    load();
    // A résumé chosen with Change below counts too.
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "session" && Object.keys(changes).some((k) => k.startsWith("je_resume_choice:"))) load();
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }, [tab.id, tab.url]);
  if (tab.id == null || chosen !== false) return null;
  const others = saved.jobs.filter((j) => !choices.some((c) => c.id === j.id));
  const yes = async (id: string) => {
    // Never a silent press (089): nothing picked says so.
    if (!id) return setNote("Pick the job in the list first.");
    // Only for the page in front: a panel behind a tab switch asks again.
    const now = await targetTab();
    if (now?.id != null && now.id !== tab.id) {
      refreshTab();
      return setNote("The page changed. Choose again for this page.");
    }
    setBusy(true);
    setNote("");
    const r = await onYes(id);
    setBusy(false);
    if (r.ok) reloadSaved?.();
    else setNote("Couldn't save that. Try again.");
  };
  const usual = async () => {
    setBusy(true);
    setNote("");
    const r = (await send({ type: "chooseResume", tabId: tab.id, resumeId: null, filename: "" })) as { ok?: boolean } | null;
    // 091 FR-603: "my usual résumé" is the answer to the job question too,
    // whichever card asked it (refused while the work switch is off: fine).
    if (r?.ok) await send({ type: "confirmWorkChoice", tabId: tab.id, jobId: null }).catch(() => null);
    setBusy(false);
    if (r?.ok) setChosen(true);
    else setNote("Couldn't save that. Try again.");
  };
  const name = (j: SavedJob) => [j.title, j.company].filter(Boolean).join(" · ");
  const open = (j: SavedJob) => {
    const base = appUrl();
    if (base && j.job_listing_id) chrome.tabs.create({ url: `${base}/jobs/${encodeURIComponent(j.job_listing_id)}` }).catch(() => {});
  };
  return (
    <Card className="flex flex-col gap-2" aria-live="polite" data-testid="which-job">
      <span className="text-[13px] text-quiet">Which job is this?</span>
      <Muted>Your résumé and letter go in once you say. Never another job's.</Muted>
      {choices.length === 1 ? (
        <div className="flex flex-col gap-1.5" role="group" aria-labelledby="which-job-one">
          <span id="which-job-one" className="text-sm">
            Is this <strong className="break-words">{name(choices[0])}</strong>?
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={busy} onClick={() => yes(choices[0].id)}>
              Yes
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onNo(choices[0].id)}>
              No
            </Button>
            <Button variant="link" size="sm" className="ml-auto px-0" onClick={() => open(choices[0])}>
              <ExternalLink />
              Open it
            </Button>
          </div>
        </div>
      ) : (
        choices.map((j) => (
          <div key={j.id} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 break-words text-sm">{name(j)}</span>
            <Button variant="link" size="sm" className="px-0" aria-label={`Open ${j.title}`} onClick={() => open(j)}>
              <ExternalLink />
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => yes(j.id)}>
              This one
            </Button>
          </div>
        ))
      )}
      {others.length > 0 && (
        // Picking in the list only selects (arrow keys change it on Windows);
        // "It's this one" says so.
        <div className="flex flex-wrap items-center gap-2">
          <Select
            ref={list}
            aria-label="Another saved job"
            className="min-w-0 flex-1"
            value={other}
            disabled={busy}
            onChange={(e) => {
              setOther(e.target.value);
              setNote("");
            }}
            onInput={(e) => setOther((e.target as HTMLSelectElement).value)}
          >
            <option value="">{choices.length ? "Another saved job…" : "Pick the saved job…"}</option>
            {others.map((j) => (
              <option key={j.id} value={j.id}>
                {name(j)}
              </option>
            ))}
          </Select>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => yes(other || list.current?.value || "")}>
            It&apos;s this one
          </Button>
        </div>
      )}
      <Button variant="ghost" size="sm" className="h-auto justify-start whitespace-normal px-0 text-left" disabled={busy} onClick={usual}>
        Not a saved job: use my usual résumé
      </Button>
      {note && <span className="text-xs text-destructive">{note}</span>}
    </Card>
  );
}

/** No form here (yet): say so plainly, and still let the user try. */
export function NoForm({ known }: { known: boolean }) {
  const { tab } = usePanel();
  const [busy, setBusy] = React.useState(false);
  // The job an Apply press suggests here, when it has files of its own.
  const { suggestion } = useJobSuggestion();
  const choice = suggestion ? filesLabel(suggestion) : null;
  // Never a silent press (071 P): what the status line can't say is said here.
  const [note, setNote] = React.useState("");
  React.useEffect(() => setNote(""), [tab.url]);
  const fill = async (withJob: string | null) => {
    if (tab.id == null) return;
    setBusy(true);
    setNote("");
    let r: Reply = null;
    try {
      r = await send({ type: "pressAutofill", tabId: tab.id, ...(withJob ? { withJob } : {}) });
      // Didn't start (no answer, a failure, the page moved): once more by itself (090 US6).
      if (retryOnce(r)) r = await send({ type: "pressAutofill", tabId: tab.id, ...(withJob ? { withJob } : {}) });
    } finally {
      setBusy(false);
    }
    setNote(r?.problem === "moved" ? PRESS_SAYS.failed : pressSays(r));
  };
  return (
    <div className="flex flex-col gap-2 px-1">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground" role="status">
        <span>{known ? "No form on this page yet. Open the application and Autofill appears here." : "Looking at this page…"}</span>
        {known && tab.id != null && (choice ? (
          // A job suggested here with files of its own: the same two choices (spec 040).
          <span className="flex gap-1">
            <Button variant="ghost" size="sm" busy={busy} onClick={() => fill(suggestion?.jobId || null)}>
              {choice}
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => fill(null)}>
              Use my usual résumé
            </Button>
          </span>
        ) : (
          <Button variant="ghost" size="sm" busy={busy} onClick={() => fill(null)}>
            Fill anyway
          </Button>
        ))}
      </div>
      {note && (
        <span className="text-xs text-destructive" role="status" data-testid="press-note">
          {note}
        </span>
      )}
      {/* Can see a form Job Catcher can't? Never stuck (spec 017). */}
      {known && <Trouble key={tab.url} tabId={tab.id} onPoint={() => startPointing(tab.id)} />}
    </div>
  );
}

// --- Saving a posting -------------------------------------------------------


/**
 * A Workday job or application not in My Jobs yet (spec 034), read by itself
 * when the panel opens: "Applications Developer II · Northwind · Portland, OR".
 * On the job: Save, or Save & apply (saved, then the application opens). On
 * an application: Save & track (submitting it then marks it applied — and
 * even unsaved, a Submit saves it and marks it applied).
 */
function WorkdayJob({ apply, onSaved }: { apply: boolean; onSaved: (id: string) => Promise<void> }) {
  const { tab, reloadSaved, signedOut } = usePanel();
  const [job, setJob] = React.useState<ReadJob | null>(null);
  const [state, setState] = React.useState<"reading" | "ready" | "failed">("reading");
  const [busy, setBusy] = React.useState<"" | "save" | "apply">("");
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    let live = true;
    if (tab.id == null) return;
    // Workday draws the job after the page loads: read again until it's there.
    (async () => {
      for (let i = 0; i < 6 && live; i++) {
        const got = await readPage(tab.id!, tab.url);
        if (got?.title && (got.company || i >= 2)) {
          if (live) {
            setJob(got);
            setState("ready");
          }
          return;
        }
        await new Promise((r) => setTimeout(r, 700));
      }
      if (live) setState("failed");
    })();
    return () => {
      live = false;
    };
  }, [tab.id]);

  async function save(then: "save" | "apply") {
    if (!job?.title || !job.company) return;
    setBusy(then);
    setError("");
    const posting = job.url || tab.url;
    const res = await send({
      type: "saveJob",
      job: {
        url: posting,
        title: job.title.trim(),
        company: job.company.trim(),
        location: (job.location || "").trim() || "Not specified",
        is_remote: !!job.is_remote,
        workplace: workplaceOfRead(job) || null,
        description: (job.description || "").trim() || null,
        salary_min: job.salary_min || null,
        salary_max: job.salary_max || null,
        salary_period: job.salary_period || null,
      },
    });
    setBusy("");
    if (res?.error === "NOT_SIGNED_IN") return signedOut();
    if (!res?.ok && res?.error !== "Already in your tracker") return setError(res?.error || "Couldn't save. Try again.");
    if (res?.ok && res.saved?.id) await onSaved(String(res.saved.id));
    await reloadSaved();
    if (then === "apply" && tab.id != null) {
      chrome.tabs.update(tab.id, { url: `${posting.replace(/\/+$/, "")}/apply` }).catch(() => {});
    }
  }

  if (state === "failed") return null; // the usual "Save this job" is below
  const line = job ? [job.company, job.location].filter(Boolean).join(" · ") : "";
  return (
    <Card className="flex flex-col gap-2" data-testid="workday-job">
      <span className="text-[13px] text-quiet">
        {apply ? "This application · not in My Jobs" : "Workday job"}
      </span>
      {state === "reading" || !job ? (
        <Muted role="status">Reading the job…</Muted>
      ) : (
        <>
          <SectionTitle>{job.title}</SectionTitle>
          {line && <Muted>{line}</Muted>}
          {job.guessed && <Muted className="text-needs">Read from the page's heading: check this before you save.</Muted>}
          <div className="flex gap-2">
            {apply ? (
              <Button className="flex-1" busy={busy === "save"} onClick={() => save("save")}>
                {busy !== "save" && <Save />}
                Save &amp; track
              </Button>
            ) : (
              <>
                <Button className="flex-1" busy={busy === "apply"} onClick={() => save("apply")}>
                  Save &amp; apply
                </Button>
                <Button variant="outline" busy={busy === "save"} onClick={() => save("save")}>
                  {busy !== "save" && <Save />}
                  Save
                </Button>
              </>
            )}
          </div>
          {apply && <Muted>When you submit, it moves to Applied by itself.</Muted>}
          {error && <Alert tone="error">{error}</Alert>}
        </>
      )}
    </Card>
  );
}

async function readPage(tabId: number, url: string): Promise<ReadJob | null> {
  // Every site: a content script answers with the tested extractJob() (spec 044).
  try {
    const viaContent = await chrome.tabs.sendMessage(tabId, { type: "extractJob" });
    if (viaContent?.ok && viaContent.job?.title) return viaContent.job as ReadJob;
  } catch {
    /* no content script here: read the page directly */
  }
  try {
    // Open a description hidden behind "See more" first, then read the page.
    const [opened] = await chrome.scripting.executeScript({ target: { tabId }, func: expandMore });
    if (opened?.result) await new Promise((r) => setTimeout(r, 500));
    const [result] = await chrome.scripting.executeScript({ target: { tabId }, func: extractJobFromPage });
    const job = (result?.result as ReadJob) ?? null;
    return job ? (tidyPageJob(job, job.url || url) as ReadJob) : null;
  } catch {
    return null;
  }
}

/** Jobs the user said aren't this page: one tap links one back. */
function Unlinked({ jobs, onLink }: { jobs: SavedJob[]; onLink: (id: string) => void }) {
  return (
    <div className="flex flex-col gap-0.5">
      {jobs.map((j) => (
        <Button key={j.id} variant="link" size="sm" className="self-start text-muted-foreground" onClick={() => onLink(j.id)}>
          Unlinked {j.title}. Link it again
        </Button>
      ))}
    </div>
  );
}

function SaveJob({
  compact,
  site,
  match,
  onSaved,
}: {
  compact: boolean;
  site: string;
  match: SavedJob | null;
  onSaved: (id: string) => Promise<void>;
}) {
  const { tab, saved, reloadSaved, signedOut } = usePanel();
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [reading, setReading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [note, setNote] = React.useState<{ tone: "info" | "success" | "warning" | "error"; text: string } | null>(null);
  const [open, setOpen] = React.useState(!compact);
  // The page found to be a saved job only after the card drew open (its list
  // came late): folded to "Update this job from the page" — never a card the
  // user pressed, picked in or typed in (072 D2c).
  const touched = React.useRef(false);
  const touch = () => {
    touched.current = true;
  };
  React.useEffect(() => {
    if (compact && !touched.current && !draft && !reading && !saving) setOpen(false);
    // Only when compact changes: the user's own presses decide after that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compact]);
  const [savedLink, setSavedLink] = React.useState<string | null>(null);
  const [savedCard, setSavedCard] = React.useState<SavedDetails | null>(null);
  // "Save to: <folder>" (spec 060 D): the folder chosen last, until another is chosen.
  const folder = useSaveFolders();

  // The same posting saved before (spec 056): the app updates that job.
  const again = draft ? saved.jobs.find((j) => samePosting(j, draft.url)) || null : null;
  const dup = draft && !again ? findDuplicate(draft, saved.jobs) : null;

  async function read() {
    if (!tab.id) return;
    setNote(null);
    // Google's job search is never read as one job (spec 054): no made-up
    // title like "Search Results". The job's own page reads properly.
    if (isGoogleSearch(tab.url)) {
      setNote({ tone: "info", text: "Google's job list can't be saved from here. Open the job on its own site (its Apply link), then save it there." });
      return;
    }
    setReading(true);
    const job = await readPage(tab.id, tab.url);
    setReading(false);
    if (!job) {
      setNote({ tone: "error", text: "Can't read this page. Open the job posting as a normal page and try again." });
      return;
    }
    const found: Draft = draftFrom(job, tab.url);
    // One press (spec 044): a posting read from its site's own job data (a
    // site reader, JSON-LD, microdata) is saved at once and checked after.
    // A guess from headings (any page: an article, a list), a page that
    // didn't say enough, or a job already in My Jobs (spec 056: this very
    // posting too, which a save updates) is shown first.
    const fromJobData = !!job._via && job._via !== "generic";
    const known = findDuplicate(found, saved.jobs) || saved.jobs.some((j) => samePosting(j, found.url));
    if (fromJobData && found.title.trim() && found.company.trim() && !known) {
      await save(found);
      return;
    }
    setDraft(found);
    if (!job.title || !job.company) setNote({ tone: "info", text: "Couldn't read all of it. Add the title and company, then save." });
  }

  async function save(job: Draft | null = draft) {
    if (!job) return;
    const draft = job;
    if (!draft.title.trim() || !draft.company.trim()) {
      setNote({ tone: "warning", text: "Add at least a title and a company." });
      return;
    }
    setSavedLink(null);
    setSavedCard(null);
    const num = (v: string) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
    };
    const updating = saved.jobs.some((j) => samePosting(j, draft.url));
    setSaving(true);
    // The folder shown in the picker; with no picker (folders not read), the background's own choice.
    const res = await send({ type: "saveJob", job: payloadFrom(draft), ...(folder.folders.length ? { folder: folder.chosen } : {}) });
    setSaving(false);
    if (res?.ok || res?.error === "Already in your tracker") {
      // Said only when the app put it there (a job saved before stays where it was).
      const into = folder.name && res?.saved?.collection_id === folder.chosen ? ` · In ${folder.name}` : "";
      setNote({
        tone: "success",
        text: res?.ok ? `${updating ? "Updated" : "Saved"}: ${draft.title.trim()} at ${draft.company.trim()}${into}` : "Already in My Jobs.",
      });
      setDraft(null);
      // Its page in the app, where every detail can be changed.
      const listing = res?.saved?.job_listing_id;
      if (listing && appUrl()) setSavedLink(`${appUrl()}/jobs/${encodeURIComponent(String(listing))}`);
      // The job saved from this page belongs to it, even when the server
      // handed back one saved before from another address.
      if (res?.ok && res.saved?.id) {
        // Check the details AFTER the save (spec 044): each one a tap to fix.
        // What was SAVED, as My Jobs shows it (spec 054): the app reads a
        // pay the posting's text states when the page gave none.
        const listing = (res.saved.job_listing || {}) as {
          location?: string;
          salary_min?: number | null;
          salary_max?: number | null;
          salary_period?: string | null;
          workplace?: string | null;
        };
        const pay = listing.salary_min || listing.salary_max ? listing : { salary_min: num(draft.salary_min), salary_max: num(draft.salary_max), salary_period: draft.salary_period };
        setSavedCard({
          id: String(res.saved.id),
          title: draft.title.trim(),
          company: draft.company.trim(),
          location: listing.location && listing.location !== "Not specified" ? listing.location : draft.location.trim(),
          pay: payLine(pay.salary_min, pay.salary_max, pay.salary_period),
          // As My Jobs shows it: the server's reading of the page and its text.
          workplace: workplaceSays(listing.workplace),
        });
        await onSaved(String(res.saved.id));
      }
      reloadSaved();
    } else if (res?.error === "NOT_SIGNED_IN") {
      signedOut();
    } else {
      setNote({ tone: "error", text: res?.error || "Couldn't save. Try again." });
    }
  }

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));

  if (compact && !open && !draft) {
    return (
      <div className="flex flex-col gap-1.5">
        {/* One press saves: where it goes is chosen before it (spec 060 D). A job saved before stays in its folder. */}
        {!(match && samePosting(match, tab.url)) && <FolderPicker folders={folder.folders} value={folder.chosen} onChange={folder.choose} />}
        <Button
          variant="link"
          size="sm"
          className="self-start"
          onClick={() => {
            setOpen(true);
            void read();
          }}
        >
          <Save />
          {match ? (samePosting(match, tab.url) ? "Update this job from the page" : "Save this page as a new job") : "Not saved yet? Save this job"}
        </Button>
      </div>
    );
  }

  return (
    <Card className="flex flex-col gap-3" onPointerDownCapture={touch} onKeyDownCapture={touch} onFocusCapture={touch} onChangeCapture={touch} onInputCapture={touch}>
      {!draft && (
        <>
          <div className="flex flex-col gap-0.5">
            <SectionTitle>Save this job</SectionTitle>
            <Muted>Saves the posting on {site} to My Jobs in one press. You can change any detail after.</Muted>
          </div>
          <FolderPicker folders={folder.folders} value={folder.chosen} onChange={folder.choose} disabled={reading || saving} />
          <Button onClick={read} busy={reading || saving} variant={compact ? "outline" : "default"} className="w-full">
            {!reading && !saving && <Save />}
            {reading ? "Reading the page…" : saving ? "Saving…" : "Save this job"}
          </Button>
          <Muted className="flex items-center gap-1.5">
            <MousePointerClick className="size-3.5" aria-hidden />
            Tip: highlight the description first to save exactly that text.
          </Muted>
        </>
      )}

      {draft && (
        <div className="flex flex-col gap-2.5">
          <SectionTitle>Check the details</SectionTitle>
          {again && (
            <Alert tone="info">
              You saved this job before as <b>{again.title}</b> at {again.company}. Saving updates it, never a second copy.
            </Alert>
          )}
          {dup && (
            <Alert tone="warning">
              You already saved <b>{dup.title}</b> at {dup.company}. Saving again makes a second copy.
            </Alert>
          )}
          {/* Focus moves to the form that replaced the button. */}
          <Field label="Job title">{(id) => <Input id={id} autoFocus value={draft.title} onChange={(e) => set("title", e.target.value)} />}</Field>
          <Field label="Company">{(id) => <Input id={id} value={draft.company} onChange={(e) => set("company", e.target.value)} />}</Field>
          <div className="flex items-end gap-3">
            <Field label="Location" className="flex-1">
              {(id) => <Input id={id} value={draft.location} onChange={(e) => set("location", e.target.value)} />}
            </Field>
            <Field label="Workplace" className="w-28">
              {(id) => (
                <Select
                  id={id}
                  value={workplaceShown(draft)}
                  // A choice made here is the person's: it is sent as the workplace.
                  onChange={(e) => setDraft((d) => (d ? { ...d, workplace: e.target.value as Workplace, is_remote: e.target.value === "remote" } : d))}
                >
                  <option value="">—</option>
                  <option value="remote">Remote</option>
                  <option value="hybrid">Hybrid</option>
                  <option value="onsite">On-site</option>
                </Select>
              )}
            </Field>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Pay from">{(id) => <Input id={id} inputMode="numeric" value={draft.salary_min} onChange={(e) => set("salary_min", e.target.value)} />}</Field>
            <Field label="Pay to">{(id) => <Input id={id} inputMode="numeric" value={draft.salary_max} onChange={(e) => set("salary_max", e.target.value)} />}</Field>
            <Field label="Per">
              {(id) => (
                <Select id={id} value={draft.salary_period} onChange={(e) => set("salary_period", e.target.value)}>
                  <option value="">—</option>
                  <option value="yearly">Year</option>
                  <option value="hourly">Hour</option>
                </Select>
              )}
            </Field>
          </div>
          <Field label="Description">
            {(id) => <Textarea id={id} rows={6} value={draft.description} onChange={(e) => set("description", e.target.value)} />}
          </Field>
          {/* A job saved before stays in its folder: no choice to make. */}
          {!again && <FolderPicker folders={folder.folders} value={folder.chosen} onChange={folder.choose} disabled={saving} />}
          <div className="flex gap-2">
            <Button onClick={() => save()} busy={saving} variant={dup ? "secondary" : "default"} className="flex-1">
              {!saving && <Save />}
              {again ? "Update the saved job" : dup ? "Save a second copy" : "Save to My Jobs"}
            </Button>
            <Button variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {note && <Alert tone={note.tone}>{note.text}</Alert>}
      {savedCard && <SavedCard job={savedCard} link={savedLink} onChange={setSavedCard} />}
      {savedLink && !savedCard && (
        <Button variant="link" size="sm" className="self-start" onClick={() => chrome.tabs.create({ url: savedLink }).catch(() => {})}>
          <ExternalLink />
          Open it in My Jobs
        </Button>
      )}
    </Card>
  );
}

/** "Save to: <folder>" (spec 060 D): My Jobs with no folder, or one of the user's folders. Nothing when there are none. */
function FolderPicker({ folders, value, onChange, disabled }: { folders: Folder[]; value: string; onChange: (id: string) => void; disabled?: boolean }) {
  const id = React.useId();
  if (!folders.length) return null;
  return (
    <div className="flex items-center gap-2" data-testid="save-folder">
      <Label htmlFor={id} className="shrink-0">
        Save to
      </Label>
      <Select id={id} className="min-w-0 flex-1" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">My Jobs (no folder)</option>
        {folders.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </Select>
    </div>
  );
}

interface SavedDetails {
  id: string;
  title: string;
  company: string;
  location: string;
  pay: string;
  /** "Remote" / "Hybrid" / "On-site", or "" when the posting doesn't say. */
  workplace: string;
}


/**
 * What was just saved (spec 044): title, company, place and pay in a compact
 * card, each fixed in one tap (pay in the app, where the job opens). Fixes
 * change only this user's saved job.
 */
function SavedCard({ job, link, onChange }: { job: SavedDetails; link: string | null; onChange: (j: SavedDetails) => void }) {
  const { reloadSaved, signedOut } = usePanel();
  const [editing, setEditing] = React.useState<"title" | "company" | "location" | null>(null);
  const [value, setValue] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const open = () => link && chrome.tabs.create({ url: link }).catch(() => {});

  async function fix() {
    if (!editing) return;
    const v = value.trim();
    if (!v || v === job[editing]) return setEditing(null);
    setBusy(true);
    setError("");
    const res = await send({ type: "fixSavedJob", id: job.id, patch: { [editing]: v } });
    setBusy(false);
    if (res?.ok) {
      onChange({ ...job, [editing]: v });
      setEditing(null);
      reloadSaved();
    } else if (res?.error === "NOT_SIGNED_IN") signedOut();
    else setError(res?.error || "Couldn't save that. Try again.");
  }

  const rows: Array<{ key: "title" | "company" | "location" | "pay"; label: string; value: string }> = [
    { key: "title", label: "Title", value: job.title },
    { key: "company", label: "Company", value: job.company },
    { key: "location", label: "Place", value: job.location },
    { key: "pay", label: "Pay", value: job.pay },
  ];
  return (
    <div className="flex flex-col gap-1 rounded-lg p-2 ring-1 ring-foreground/10" data-testid="saved-card">
      <Muted>Wrong? Tap a detail to fix it.</Muted>
      <dl className="flex flex-col">
        {rows.map((r) => (
          <div key={r.key} className="flex min-h-11 items-center gap-2">
            <dt className="w-16 shrink-0 text-xs text-muted-foreground">{r.label}</dt>
            <dd className="min-w-0 flex-1">
              {editing === r.key ? (
                <form
                  className="flex gap-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void fix();
                  }}
                >
                  <Input aria-label={r.label} autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
                  <Button type="submit" size="sm" busy={busy}>
                    Save
                  </Button>
                </form>
              ) : (
                <button
                  type="button"
                  // The whole detail, wrapped: a long title is read, not cut (spec 050).
                  className="min-h-11 w-full cursor-pointer break-words rounded px-1 py-1.5 text-left text-sm hover:bg-muted"
                  aria-label={`Fix ${r.label.toLowerCase()}: ${r.value || "not set"}`}
                  onClick={() => {
                    if (r.key === "pay") return void open();
                    setValue(r.value);
                    setError("");
                    setEditing(r.key);
                  }}
                >
                  {r.value || <span className="text-muted-foreground">Add</span>}
                </button>
              )}
            </dd>
          </div>
        ))}
        {/* Read from the posting (spec 055): shown as saved, never a guess. */}
        <div className="flex min-h-11 items-center gap-2" data-testid="saved-workplace">
          <dt className="w-16 shrink-0 text-xs text-muted-foreground">Workplace</dt>
          <dd className="min-w-0 flex-1 px-1 text-sm">
            {job.workplace || <span className="text-muted-foreground">Not stated on the posting</span>}
          </dd>
        </div>
      </dl>
      {error && <Alert tone="error">{error}</Alert>}
      {link && (
        <Button variant="link" size="sm" className="self-start" onClick={open}>
          <ExternalLink />
          Open it in My Jobs
        </Button>
      )}
    </div>
  );
}

// --- Indeed "My jobs" -------------------------------------------------------

const STAGES = ["Interested", "Referral Sent", "Applied", "Phone Screen", "Take-Home Assignment", "Interview", "Offer", "Rejected"];

interface App {
  title: string;
  company: string;
  location?: string;
  url?: string;
  status?: string;
  stage?: string;
}
type Row = App & { keep: boolean; chosen: string };
type Outcome = { action: "updated" | "imported" | "skipped"; title: string; company: string; stage?: string };

function IndeedSync() {
  const { tab, reloadSaved, signedOut } = usePanel();
  const [rows, setRows] = React.useState<Row[] | null>(null);
  const [busy, setBusy] = React.useState<"read" | "sync" | null>(null);
  const [note, setNote] = React.useState<string>("");
  const [result, setResult] = React.useState<{ updated: number; imported: number; skipped: number; outcomes: Outcome[] } | null>(null);
  // What was sent, so each outcome can open its application (spec 050).
  const [synced, setSynced] = React.useState<App[]>([]);

  async function read() {
    if (!tab.id) return;
    setBusy("read");
    setNote("");
    setResult(null);
    let res = null;
    try {
      res = await chrome.tabs.sendMessage(tab.id, { type: "readApplications" });
    } catch {
      res = null;
    }
    setBusy(null);
    if (!res) return setNote("Couldn't reach the Indeed tab. Refresh it once, then try again.");
    if (!res.ok || !res.applications?.length)
      return setNote("No applications found. Open Indeed › My jobs › Applied, then try again.");
    setRows((res.applications as App[]).map((a) => ({ ...a, keep: true, chosen: a.stage || "Applied" })));
  }

  async function sync() {
    const items = (rows || [])
      .filter((r) => r.keep)
      .map((r) => ({ title: r.title, company: r.company, location: r.location || "Not specified", url: r.url || undefined, stage: r.chosen }));
    if (!items.length) return setNote("Tick at least one application.");
    setBusy("sync");
    const res = await send({ type: "syncApplications", applications: items });
    setBusy(null);
    if (res?.error === "NOT_SIGNED_IN") return signedOut();
    if (!res?.ok) return setNote(`Couldn't sync: ${res?.error || "unknown error"}`);
    setSynced(items);
    setRows(null);
    setResult({ updated: res.updated || 0, imported: res.imported || 0, skipped: res.skipped || 0, outcomes: res.outcomes || [] });
    reloadSaved();
  }

  const picked = rows?.filter((r) => r.keep).length ?? 0;
  const update = (i: number, patch: Partial<Row>) => setRows((rs) => rs && rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <span className="text-[13px] text-quiet">Indeed · My jobs</span>
        <SectionTitle>Sync your applications</SectionTitle>
        <Muted>Brings each application's status into My Jobs. You check the list first.</Muted>
      </div>
      {!rows && (
        <Button onClick={read} busy={busy === "read"} className="w-full">
          {busy !== "read" && <RefreshCw />}
          {busy === "read" ? "Reading the page…" : "Read my Indeed applications"}
        </Button>
      )}
      {rows && (
        <>
          <ul className="flex flex-col divide-y rounded-lg ring-1 ring-foreground/10">
            {rows.map((r, i) => (
              <li key={`${r.title}-${r.company}-${i}`} className="flex flex-col gap-1.5 p-2.5">
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    autoFocus={i === 0}
                    className="mt-0.5 size-4 accent-[var(--primary)]"
                    checked={r.keep}
                    onChange={(e) => update(i, { keep: e.target.checked })}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words font-medium">{r.title}</span>
                    <span className="block break-words text-xs text-muted-foreground">
                      {[r.company, r.location].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <Badge variant="secondary">{r.status || "Applied"}</Badge>
                </label>
                <div className="ml-6 flex flex-wrap items-center gap-2">
                  <Select aria-label={`Stage for ${r.title}`} value={r.chosen} onChange={(e) => update(i, { chosen: e.target.value })} className="w-auto">
                    {STAGES.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </Select>
                  {r.url && <OpenLink url={r.url} label={r.title} />}
                </div>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button onClick={sync} busy={busy === "sync"} className="flex-1">
              Sync {picked}
            </Button>
            <Button variant="ghost" onClick={() => setRows(null)}>
              Cancel
            </Button>
          </div>
        </>
      )}
      {note && <Alert tone="warning">{note}</Alert>}
      {result && (
        <div className="flex flex-col gap-2">
          <Alert tone="success">
            {result.updated} updated · {result.imported} added{result.skipped ? ` · ${result.skipped} skipped` : ""}
          </Alert>
          {(["updated", "imported", "skipped"] as const).map((action) => {
            const items = result.outcomes.filter((o) => o.action === action);
            if (!items.length) return null;
            const label = { updated: "Already tracked, updated", imported: "New to My Jobs", skipped: "Skipped" }[action];
            return (
              <div key={action} className="flex flex-col gap-1">
                <Muted className="font-medium">
                  {label} ({items.length})
                </Muted>
                {items.map((o, i) => {
                  const url = synced.find((s) => s.title === o.title && s.company === o.company)?.url;
                  return (
                    <div key={i} className="flex items-center gap-2">
                      <p className="min-w-0 flex-1 break-words text-xs">
                        {o.title} · {o.company}
                        {action !== "skipped" && o.stage ? ` → ${o.stage}` : ""}
                      </p>
                      {url && <OpenLink url={url} label={o.title} />}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

/** Open an application read off a job board, in a new tab. */
function OpenLink({ url, label }: { url: string; label: string }) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={`Open ${label}`} title="Open it" onClick={() => chrome.tabs.create({ url }).catch(() => {})}>
      <ExternalLink />
    </Button>
  );
}

// --- Nothing to do here -----------------------------------------------------

function Elsewhere() {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
      <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
        <FileText className="size-5" aria-hidden />
      </span>
      <SectionTitle>Open a job or an application</SectionTitle>
      <Muted className="max-w-64">
        On a job posting, Job Catcher saves it to My Jobs. On an application form, it fills in your details for you to check.
      </Muted>
      <Muted className="flex items-center gap-1">
        <ExternalLink className="size-3" aria-hidden /> Works on any job site.
      </Muted>
    </div>
  );
}
