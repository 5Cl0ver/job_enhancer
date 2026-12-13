"""What needs the user, across every feature (spec 048): the application
waiting on them, sites that stopped a bot for a check, found jobs to look
at, email updates to look at, and AI requests waiting for their OK."""

from __future__ import annotations

from app.models.apply import (
    APPLY_FINAL_CHECK,
    APPLY_NEEDS_YOU,
    APPLY_PREPARE,
    APPLY_REVIEW,
    APPLY_SUBMITTING,
)
from app.models.bots import HEALTH_NEEDS_YOU
from app.services import apply_runs, email_review, scout_results
from app.services.actions import confirmations
from app.services.actions.apply import status_of
from app.services.actions.base import ActionIn, Ctx, action, out
from app.services.bots import health

# The application statuses where the next move is the user's.
APPLY_WAITS = (
    APPLY_PREPARE,
    APPLY_NEEDS_YOU,
    APPLY_REVIEW,
    APPLY_FINAL_CHECK,
    APPLY_SUBMITTING,
)


class NoInput(ActionIn):
    pass


def _plural(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


@action("needs_you", NoInput)
async def needs_you(ctx: Ctx, data: NoInput) -> dict:
    items: list[dict] = []

    run = await apply_runs.open_run(ctx.db, ctx.user_id)
    if run is not None and run.status in APPLY_WAITS:
        s = status_of(await apply_runs.view(ctx.db, run, full=False))
        job = " at ".join(x for x in (s["job"]["title"], s["job"]["company"]) if x)
        items.append(
            {
                "kind": "apply",
                "title": f"Your application: {job}" if job else "Your application",
                "detail": s["next"],
                "run_id": s["run_id"],
            }
        )

    for h in await health.shown_sites(ctx.db, ctx.user_id):
        if h.status == HEALTH_NEEDS_YOU:
            items.append(
                out(
                    {
                        "kind": "site_check",
                        "title": f"{h.site} needs you",
                        "detail": h.problem or "Open the site and clear its check.",
                        "site": h.site,
                        "since": h.waiting_since,
                    }
                )
            )

    found = await scout_results.count_new_for_you(ctx.db, ctx.user_id)
    if found:
        items.append(
            {
                "kind": "results",
                "title": _plural(found, "found job", "found jobs") + " to look at",
                "detail": "Save or skip them.",
                "count": found,
            }
        )

    mail = await email_review.count_to_review(ctx.db, ctx.user_id)
    if mail:
        items.append(
            {
                "kind": "email",
                "title": _plural(mail, "email update", "email updates"),
                "detail": "Look them over in Email updates.",
                "count": mail,
            }
        )

    for card in await confirmations.pending(ctx):
        items.append(
            {
                "kind": "confirm",
                "title": card["summary"],
                "detail": "Waiting for your OK.",
                "confirm_id": card["confirm_id"],
                "expires_at": card["expires_at"],
            }
        )

    return {"count": len(items), "items": items}
