"""Job Catcher's rule map (072 D1). Public: the map is the same for everyone
and holds no one's data (which box asks for which profile answer, never an
answer). ``If-None-Match`` with the current ETag answers 304."""

import json

from fastapi import APIRouter, Depends, Request, Response
from slowapi import Limiter
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.services.fill_rules import service as svc
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)

# no-cache: a browser may keep the map but must ask (a 304 when unchanged), so a
# map the owner turned off is never served from an old copy.
CACHE = "no-cache"


@router.get("")
@_limiter.limit("60/minute")
async def get_fill_rules(
    request: Request, db: AsyncSession = Depends(get_db)
) -> Response:
    body, etag = await svc.build_map(db)
    headers = {"ETag": etag, "Cache-Control": CACHE}
    wanted = [t.strip() for t in request.headers.get("if-none-match", "").split(",")]
    if etag in wanted or f"W/{etag}" in wanted:
        return Response(status_code=304, headers=headers)
    return Response(
        content=json.dumps(body, separators=(",", ":"), ensure_ascii=False),
        media_type="application/json",
        headers=headers,
    )
