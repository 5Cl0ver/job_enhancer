"""About the app: the credits the data it ships with asks for (spec 049 PR B,
research R7). Public: no sign-in needed."""

from fastapi import APIRouter
from pydantic import BaseModel

from app.services.field_data import lookup

router = APIRouter()


class Credit(BaseModel):
    name: str
    text: str
    license: str
    license_url: str
    url: str


def credits() -> list[Credit]:
    release = lookup.release() or "31.0"
    return [
        Credit(
            name=f"O*NET® {release} Database",
            text=(
                f"This app includes information from the O*NET® {release} "
                "Database by the U.S. Department of Labor, Employment and "
                "Training Administration (USDOL/ETA), used under the CC BY 4.0 "
                "license. Job Enhancer has modified all or some of this "
                "information. USDOL/ETA has not approved, endorsed, or tested "
                "these modifications. O*NET® is a trademark of USDOL/ETA."
            ),
            license="CC BY 4.0",
            license_url="https://creativecommons.org/licenses/by/4.0/",
            url="https://www.onetcenter.org/database.html",
        )
    ]


@router.get("/credits", response_model=list[Credit])
async def get_credits() -> list[Credit]:
    return credits()
