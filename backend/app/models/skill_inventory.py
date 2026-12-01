"""SkillInventory ORM model — the skills a user says they have (spec 047 C).

When a posting names a skill the master résumé doesn't show, the app asks
once: **Have it / A little / No**. The answer is kept here so the same skill
is never asked again. Only "have" skills may be added to a built résumé, and
only as items in one of the user's own skills rows (never as a bullet).

``skill`` is the lowercase word-list name ("kubernetes", "active directory").
"""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base

LEVELS = ("have", "some", "no")


class SkillInventory(Base):
    __tablename__ = "skill_inventory"
    __table_args__ = (
        UniqueConstraint("user_id", "skill", name="uq_skill_inventory_user_skill"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    skill: Mapped[str] = mapped_column(String(40), nullable=False)
    # "have" | "some" | "no"
    level: Mapped[str] = mapped_column(String(10), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    def __repr__(self) -> str:
        return f"<SkillInventory level={self.level!r}>"
