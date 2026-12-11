"""AI service — LangChain NVIDIA NIM integration for document generation.

Models: settings.nvidia_models in order, with the same skip-retired and
fallback as Smart boost (ai_boost.models_in_order) — NVIDIA retires model ids
on an EOL schedule, so a retired NVIDIA_MODEL can't break these paths.
Smart boost's short helpers go through services/ai_boost.py instead.
Free tier: 40 RPM. On 429, raise HTTPException(429) with Retry-After header.
Constitution Principle III requires logging model_used and generation_ms.
"""

import asyncio
import json
import logging
import re
import time

from fastapi import HTTPException
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_nvidia_ai_endpoints import ChatNVIDIA

from app.config import settings

logger = logging.getLogger(__name__)

_BASE_URL = "https://integrate.api.nvidia.com/v1"
# One answer from the server, whatever happens: every model, the client set-up
# and a letter's second try all share this (spec 069 B). The app waits 90 s
# before it says "That took too long", so the server always answers first.
_TOTAL_DEADLINE_S = 75
# A letter that breaks the rules is asked for again only while there's time.
_RETRY_IF_UNDER_S = 35
_THINK = re.compile(r"<think>.*?(?:</think>|$)", re.S | re.I)

_RESUME_SYSTEM_PROMPT = """You tailor a person's resume to one job.
Use ONLY facts that are in the BASE RESUME. Never invent or change employers,
job titles, dates, schools, degrees, certifications, tools or numbers.
If the job asks for a skill the resume doesn't show, leave it out: don't add it
to the skills, a bullet or the summary, not even as "familiarity" or "exposure".
Keep every role with its exact title, employer and dates, newest first.
Put what this job cares about first, and use the posting's words only where
they are true for this person.
Output ONLY the tailored resume text, preserving professional formatting.
Do not include commentary or explanations, just the resume content."""

_COVER_LETTER_SYSTEM_PROMPT = """You write a short cover letter that sounds like a real person wrote it.

Facts:
- Use ONLY facts that are in the RESUME. Never invent employers, numbers, tools,
  certifications, courses or plans (never "I plan to earn ...").
- Never mention a skill or experience the person doesn't have, and never point
  out gaps ("while my experience is ...", "although I haven't ...").

Shape:
- About 230 words (never under 180, never over 250) in 3 paragraphs of 4
  sentences each. No headings, no bullets.
- First line: "Hi <name>," only if the JOB DESCRIPTION names the person hiring
  for this job; otherwise "Hello <company> team,".
- Paragraph 1 opens with one specific thing about this company or this work,
  taken from the JOB DESCRIPTION, and why it fits the person.
- Paragraph 2 tells one real story from the RESUME: what they did, how, and
  what changed (use the resume's own number if it has one).
- Paragraph 3 ties two or three matching skills from the RESUME to the job, then
  one plain closing line.
- End with "Sincerely," and then "[Name]" on its own line.

Voice: plain words, short sentences, first person; contractions are fine.
Never write: "I am writing to express my interest", "I am excited to apply",
"fast learner", "quick learner", "resonates", "competitive edge",
"proven track record", "passionate", "thrilled", "leverage", "valuable asset",
"hit the ground running", "I would welcome the opportunity".
Don't write [name], [email], [phone] or any other [bracketed] text except the
final [Name]. Output ONLY the letter."""


# --- Prompt builders (shared by the NVIDIA path AND the "bring your own Claude"
# bridge, which pastes these into the user's own Claude). One definition, so the
# free model and the user's model are asked for exactly the same thing. --------


def _not_shown(resume_text: str, job_description: str) -> str:
    """A line naming the job's skills the résumé doesn't show, or ""."""
    from app.services import letter_quality

    missing = letter_quality.missing_skills(resume_text, job_description)
    if not missing:
        return ""
    return (
        "\nThe resume does NOT show these skills from the job, so never mention "
        "or claim them: " + ", ".join(missing) + ".\n"
    )


def _resume_user_content(
    resume_text: str, job_description: str, job_title: str, company: str
) -> str:
    return f"""JOB TITLE: {job_title}
COMPANY: {company}
JOB DESCRIPTION:
{job_description}

BASE RESUME:
{resume_text}
{_not_shown(resume_text, job_description)}
Tailor the resume for this role now. Keep every role, title and date exactly,
and use only facts from the resume."""


def _cover_letter_user_content(
    resume_text: str, job_description: str, job_title: str, company: str
) -> str:
    return f"""JOB TITLE: {job_title}
COMPANY: {company}
JOB DESCRIPTION:
{job_description}

APPLICANT RESUME:
{resume_text}
{_not_shown(resume_text, job_description)}
Write the letter now: about 230 words, only facts from the resume, an opening
about this job in particular, no stock phrases, and end with "Sincerely," and
[Name]."""


# The fast flow: the user copies our prompt into their Claude, copies the reply,
# and pastes it back into the extension — which renders a formatted PDF. So we
# want the answer RIGHT IN THE CHAT (artifacts are slow to build), cleanly
# Markdown-formatted (our PDF renderer turns ##/-/** into headings/bullets/bold),
# with no commentary or placeholders. Rules go FIRST — leading text carries most weight.
def _bridge_output_rules(doc_label: str) -> str:
    common = f"""IMPORTANT — follow these output rules exactly:
- Write the {doc_label} directly in this chat so I can copy it immediately. Do NOT put it in an artifact, canvas, or downloadable document — that is slower; I just need the text in your reply.
- Output ONLY the {doc_label} itself — no introduction, no commentary, no notes, no questions, and no closing remarks (don't say "here's your resume" or "let me know if…").
- Use ONLY the information provided below. Do NOT invent facts and do NOT insert bracketed placeholders like [X] — if something isn't given, simply leave it out.
"""
    if "resume" in doc_label:
        return (
            common
            + """- Format it as Markdown with this EXACT structure so it renders into a clean PDF:
  # Full Name
  City, ST | phone | email | github/linkedin links   (one line, right under the name)
  ## SUMMARY            (then a short paragraph)
  ## SKILLS             (one line per category: **Category:** comma, separated, list)
  ## WORK EXPERIENCE
  **Company Name** | *Job Title* | Start Date – End Date     (ONE line per role, exactly this order; put the date range LAST)
  - achievement bullet
  - achievement bullet
  ## PROJECTS and ## EDUCATION as needed, same style.
- Use "# " only for the name and "## " for every section heading. Use "- " for bullets and **bold** for the skill category labels.
"""
        )
    return (
        common
        + """- Format it as normal business-letter paragraphs (plain text, blank line between paragraphs). You may start with "# Full Name" and a contact line, then the letter body. Do NOT use section headings or bullet lists.
"""
    )


def build_prompt(
    document_type: str,
    resume_text: str,
    job_description: str,
    job_title: str = "",
    company: str = "",
) -> str:
    """Assemble a single, self-contained prompt the user can paste straight into
    their own Claude (or any chat AI). Combines strict output rules (so the reply
    is one clean, copy-pasteable block) with the instructions + job/resume."""
    if document_type == "resume":
        system, user = (
            _RESUME_SYSTEM_PROMPT,
            _resume_user_content(resume_text, job_description, job_title, company),
        )
        rules = _bridge_output_rules("tailored resume")
    else:
        system, user = (
            _COVER_LETTER_SYSTEM_PROMPT,
            _cover_letter_user_content(
                resume_text, job_description, job_title, company
            ),
        )
        rules = _bridge_output_rules("cover letter")
    return f"{rules}\n{system}\n\n{user}"


def _get_client(model: str) -> ChatNVIDIA:
    return ChatNVIDIA(
        model=model,
        base_url=_BASE_URL,
        api_key=settings.nvidia_api_key,
        temperature=0.5,
        max_tokens=2048,
    )


# A model that can't answer now but the next may: retired (404/410) or a
# server error. Anything else (rate limit, key) is the same for every model.
_NEXT_MODEL = re.compile(
    r"\b(?:404|410|500|502|503|504)\b|not found|gone|end of life|"
    r"internal server error|bad gateway|service unavailable",
    re.I,
)


async def _invoke_with_model(
    system: str, user_content: str, budget_s: float = _TOTAL_DEADLINE_S
) -> tuple[str, int, str]:
    """Ask the configured models in order (the same list and fallback as
    Smart boost: a model the daily check found retired is skipped; a retired
    or failing one hands over to the next). Returns (content, ms, model).

    Everything, the client set-up included, fits in ``budget_s``: a slow or
    queued model ends in a plain 503 "timed out", never a request that hangs
    (spec 069 B: "Tailor résumé" waited 9 minutes)."""
    from app.services import ai_boost

    messages = [SystemMessage(content=system), HumanMessage(content=user_content)]
    models = await ai_boost.models_in_order()
    end = time.monotonic() + budget_s
    for i, model in enumerate(models):
        last = i == len(models) - 1
        start = time.monotonic()
        left = end - start
        if left < 3:
            break
        try:
            async with asyncio.timeout(left):
                # Made in a thread: setting the client up reads NVIDIA's model
                # list with a blocking call, which must not stall the server.
                client = await asyncio.to_thread(_get_client, model)
                response = await client.ainvoke(messages)
        except TimeoutError:
            logger.warning("NVIDIA NIM timed out after %.0fs (model=%s)", left, model)
            raise HTTPException(
                status_code=503,
                detail="The AI took too long and timed out. Try again in a minute.",
            ) from None
        except Exception as exc:
            exc_str = str(exc).lower()
            if "429" in exc_str or "rate limit" in exc_str:
                logger.warning("NVIDIA NIM rate limit hit (model=%s)", model)
                raise HTTPException(
                    status_code=429,
                    detail="AI rate limit reached. Please try again in a minute.",
                    headers={"Retry-After": "60"},
                ) from None
            if not last and _NEXT_MODEL.search(exc_str):
                logger.warning("NVIDIA NIM model=%s failed; trying the next", model)
                continue
            logger.error("NVIDIA NIM error (model=%s): %s", model, type(exc).__name__)
            raise HTTPException(
                status_code=503, detail="AI service temporarily unavailable"
            ) from None

        generation_ms = int((time.monotonic() - start) * 1000)
        # A reasoning model may spend its answer thinking: that part is dropped,
        # and nothing left is a failure, never an empty document.
        content = _THINK.sub("", str(response.content or "")).strip()
        if not content:
            logger.warning("NVIDIA NIM model=%s answered nothing", model)
            if not last:
                continue
            raise HTTPException(
                status_code=503,
                detail="The AI sent back nothing. Try again in a minute.",
            )
        logger.info(
            "Generated document: model=%s ms=%d chars=%d",
            model,
            generation_ms,
            len(content),
        )
        return content, generation_ms, model
    raise HTTPException(status_code=503, detail="AI service temporarily unavailable")


async def _invoke(system: str, user_content: str) -> tuple[str, int]:
    """Invoke the models and return (content, generation_ms)."""
    content, ms, _model = await _invoke_with_model(system, user_content)
    return content, ms


_AUTOFILL_SYSTEM = """You map a job application form's fields to a user's saved data.

Rules (follow EXACTLY):
- Use ONLY the USER DATA provided. NEVER invent facts.
- For every field you answer, output an object with a "value" AND a "confidence":
    "high"   = the USER DATA states this directly.
    "medium" = the USER DATA strongly implies it.
    "low"    = you are guessing beyond the USER DATA.
  Prefer "low" (or omit) over inventing an answer for legal, eligibility, or
  attestation questions the data doesn't cover — a wrong answer is worse than none.
- If the USER DATA does not address a field at all, OMIT that field entirely.
- For a field with OPTIONS, "value" MUST be the EXACT option text that best fits.
- For a plain text field, "value" is a short string.
- Respond with ONLY a JSON object mapping each field "id" to that object.
  No prose, no markdown, no explanation. Example:
  {"f0":{"value":"Bachelor's","confidence":"high"},"r1":{"value":"No","confidence":"medium"}}"""

# We DROP "low"-confidence answers: the AI guessed beyond the user's data, and a
# silent wrong answer (esp. legal/eligibility) is worse than leaving it for the user.
_AUTOFILL_KEEP_CONFIDENCE = {"high", "medium"}


# How sure the model was, as the number the extension compares (spec 015):
# it fills an answer at 0.75 or more and only suggests anything less.
_CONFIDENCE_SCORE = {"high": 0.9, "medium": 0.6}


async def map_fields(user_data: str, fields: list[dict]) -> dict[str, str]:
    """Grounded field mapping, values only (see ``map_fields_scored``)."""
    mappings, _ = await map_fields_scored(user_data, fields)
    return mappings


async def map_fields_scored(
    user_data: str, fields: list[dict]
) -> tuple[dict[str, str], dict[str, float]]:
    """Grounded, schema-constrained field mapping: given the user's data and the
    form fields the deterministic pass couldn't fill, return ({field_id: value},
    {field_id: confidence 0..1}) using ONLY that data. Low-confidence guesses
    are dropped; a choice that isn't one of a field's options is dropped. Any
    failure returns empty maps (autofill degrades gracefully)."""
    if not fields:
        return {}, {}
    user = (
        f"USER DATA:\n{user_data}\n\n"
        f"FORM FIELDS (JSON):\n{json.dumps(fields, ensure_ascii=False)}\n\n"
        "Return ONLY the JSON object mapping id -> value."
    )
    try:
        content, _ = await _invoke(_AUTOFILL_SYSTEM, user)
    except Exception as exc:  # never let AI mapping break autofill
        logger.warning("autofill map_fields failed: %s", exc)
        return {}, {}

    # Extract the JSON object from the reply (models sometimes wrap it).
    match = re.search(r"\{.*\}", content, re.DOTALL)
    if not match:
        return {}, {}
    try:
        data = json.loads(match.group(0))
    except (ValueError, TypeError):
        return {}, {}
    if not isinstance(data, dict):
        return {}, {}
    # Keep only string-ish values, capped, keyed by known field ids — and only
    # when the model was confident (see _AUTOFILL_KEEP_CONFIDENCE).
    by_id = {f.get("id"): f for f in fields}
    out: dict[str, str] = {}
    scores: dict[str, float] = {}
    for k, v in data.items():
        if k not in by_id:
            continue
        if isinstance(v, dict):
            # Confidence-tagged format {"value": ..., "confidence": ...}.
            level = str(v.get("confidence", "medium")).lower()
            if level not in _AUTOFILL_KEEP_CONFIDENCE:
                continue  # low-confidence guess — leave it for the user
            value = v.get("value")
        else:
            level = "medium"  # a bare value: not sure enough to fill by itself
            value = v
        if not isinstance(value, (str, int, float, bool)) or not str(value).strip():
            continue
        value = str(value).strip()[:500]
        options = by_id[k].get("options") or []
        if options and value.lower() not in {str(o).strip().lower() for o in options}:
            continue  # not one of the field's choices
        out[k] = value
        scores[k] = _CONFIDENCE_SCORE[level]
    return out, scores


_WORK_HISTORY_SYSTEM = """You extract EVERY job from a person's resume into structured JSON.

Rules (follow EXACTLY):
- Use ONLY what is written in the RESUME. NEVER invent jobs, employers, or dates.
- Include EVERY distinct job/role you find — do not skip any. Order MOST RECENT first.
- Return a JSON ARRAY. Each element has these keys:
  "title"       job title exactly as written,
  "company"     employer name,
  "location"    the job's "City, State" if the resume gives one for that job or in
                the contact header, else "",
  "start_month" 1-12 or null,   "start_year" 4-digit or null,
  "end_month"   1-12 or null,   "end_year"   4-digit or null,
  "current"     true if the role is ongoing / says "Present" or "Current", else false,
  "description" the role's own bullet points / responsibilities copied VERBATIM
                from the resume (keep the wording; join bullets with newlines).
                Do NOT paraphrase or embellish. "" only if the resume lists none.
- Parse dates like "Oct 2022 - Sep 2024" or "10/2022–Present". If only a year is
  given, fill the year and leave the month null. If a role is current, set
  "current": true and leave end_month/end_year null.
- Respond with ONLY the JSON array. No prose, no markdown, no explanation."""


def _clamp_int(v: object, lo: int, hi: int) -> int | None:
    try:
        n = int(v)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    return n if lo <= n <= hi else None


async def parse_work_history(resume_text: str) -> list[dict]:
    """Parse a résumé's text into a structured, ordered work-experience list
    (most recent first) so autofill can populate 'Work Experience' sections
    (Workday et al.). Grounded — only what's written; any failure returns []."""
    if not resume_text or not resume_text.strip():
        return []
    user = (
        f"RESUME:\n{resume_text.strip()[:8000]}\n\n"
        "Return ONLY the JSON array of work experience, most recent first."
    )
    try:
        content, _ = await _invoke(_WORK_HISTORY_SYSTEM, user)
    except Exception as exc:  # never let this break autofill
        logger.warning("parse_work_history failed: %s", exc)
        return []

    match = re.search(r"\[.*\]", content, re.DOTALL)
    if not match:
        return []
    try:
        data = json.loads(match.group(0))
    except (ValueError, TypeError):
        return []
    if not isinstance(data, list):
        return []

    out: list[dict] = []
    for item in data[:12]:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()[:200]
        company = str(item.get("company") or "").strip()[:200]
        if not title and not company:
            continue
        out.append(
            {
                "title": title,
                "company": company,
                "location": str(item.get("location") or "").strip()[:200],
                "start_month": _clamp_int(item.get("start_month"), 1, 12),
                "start_year": _clamp_int(item.get("start_year"), 1900, 2100),
                "end_month": _clamp_int(item.get("end_month"), 1, 12),
                "end_year": _clamp_int(item.get("end_year"), 1900, 2100),
                "current": bool(item.get("current")),
                "description": str(item.get("description") or "").strip()[:2000],
            }
        )
    return out


async def generate_tailored_resume(
    resume_text: str,
    job_description: str,
    job_title: str = "",
    company: str = "",
) -> tuple[str, str, int]:
    """Return (content, model_used, generation_ms). A skill the job asks for
    that the résumé doesn't show is taken back out of the skills lists."""
    from app.services import letter_quality

    user_content = _resume_user_content(
        resume_text, job_description, job_title, company
    )
    content, ms, model = await _invoke_with_model(_RESUME_SYSTEM_PROMPT, user_content)
    missing = letter_quality.missing_skills(resume_text, job_description)
    return letter_quality.drop_from_skill_lists(content, missing), model, ms


async def generate_cover_letter(
    resume_text: str,
    job_description: str,
    job_title: str = "",
    company: str = "",
) -> tuple[str, str, int]:
    """Return (content, model_used, generation_ms).

    The letter is checked (``letter_quality.problems``: a stock opening or
    phrase, a gap, a plan, a skill or certificate the résumé doesn't show, a
    made-up name, the length). One that breaks a rule is asked for once more
    while there's time, the better of the two is kept, and what's still wrong
    is cleaned out (``letter_quality.clean``). One allowance either way."""
    from app.services import letter_quality

    started = time.monotonic()
    missing = letter_quality.missing_skills(resume_text, job_description)
    user_content = _cover_letter_user_content(
        resume_text, job_description, job_title, company
    )
    content, ms, model = await _invoke_with_model(
        _COVER_LETTER_SYSTEM_PROMPT, user_content
    )
    issues = letter_quality.problems(
        content, resume_text, job_description, missing, company
    )
    elapsed = time.monotonic() - started
    if issues and elapsed < _RETRY_IF_UNDER_S:
        logger.info("letter: asking again (%d problems)", len(issues))
        again = (
            f"{user_content}\n\nYOUR LAST DRAFT:\n{content}\n\n"
            "Write the letter again and fix these:\n- " + "\n- ".join(issues)
        )
        try:
            second, ms2, model2 = await _invoke_with_model(
                _COVER_LETTER_SYSTEM_PROMPT,
                again,
                budget_s=_TOTAL_DEADLINE_S - elapsed,
            )
        except HTTPException:
            pass  # the first draft is kept, cleaned
        else:
            ms += ms2
            fewer = letter_quality.problems(
                second, resume_text, job_description, missing, company
            )
            if len(fewer) <= len(issues):
                content, model = second, model2
    cleaned = letter_quality.clean(
        content, resume_text, job_description, company, missing
    )
    return cleaned, model, ms


_EDUCATION_SYSTEM = """You extract EVERY school from a person's resume into structured JSON.

Rules (follow EXACTLY):
- Use ONLY what is written in the RESUME. NEVER invent schools, degrees, or dates.
- Return a JSON ARRAY, most recent first. Each element has these keys:
  "school"         the school's name exactly as written,
  "degree"         the degree as written ("Associate of Science", "B.S.", "Certificate"…), or "",
  "field_of_study" the major / field as written, or "",
  "start_year"     4-digit or null,
  "end_year"       4-digit (graduation or expected) or null.
- Certifications and courses without a school are NOT education entries.
- Respond with ONLY the JSON array. No prose, no markdown, no explanation."""


async def parse_education(resume_text: str) -> list[dict]:
    """The résumé's schools, most recent first (spec 015). Grounded — only
    what's written; any failure returns []."""
    if not resume_text or not resume_text.strip():
        return []
    user = (
        f"RESUME:\n{resume_text.strip()[:8000]}\n\n"
        "Return ONLY the JSON array of education, most recent first."
    )
    try:
        content, _ = await _invoke(_EDUCATION_SYSTEM, user)
    except Exception as exc:  # never let this break autofill
        logger.warning("parse_education failed: %s", exc)
        return []
    match = re.search(r"\[.*\]", content, re.DOTALL)
    if not match:
        return []
    try:
        data = json.loads(match.group(0))
    except (ValueError, TypeError):
        return []
    if not isinstance(data, list):
        return []
    out: list[dict] = []
    for item in data[:6]:
        if not isinstance(item, dict):
            continue
        school = str(item.get("school") or "").strip()[:200]
        if not school:
            continue
        out.append(
            {
                "school": school,
                "degree": str(item.get("degree") or "").strip()[:200],
                "field_of_study": str(item.get("field_of_study") or "").strip()[:200],
                "start_year": _clamp_int(item.get("start_year"), 1900, 2100),
                "end_year": _clamp_int(item.get("end_year"), 1900, 2100),
            }
        )
    return out
