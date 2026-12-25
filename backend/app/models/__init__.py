"""SQLAlchemy ORM models.

Import order matters for Alembic to detect all tables:
all models must be imported here before alembic env.py
calls Base.metadata.
"""

from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    pass


# Import all models so Alembic can discover them
# Spec 092: no Social Security number is ever written or read back (always on).
from app.models import ssn_events as _ssn_events  # noqa: E402
from app.models.action_confirmation import ActionConfirmation  # noqa: E402, F401
from app.models.ai_cache import AiCache  # noqa: E402, F401
from app.models.application_profile import ApplicationProfile  # noqa: E402, F401
from app.models.apply import (  # noqa: E402, F401
    ApplyPhoto,
    ApplyRequest,
    ApplyRun,
    ProfileFact,
)
from app.models.bots import (  # noqa: E402, F401
    Bot,
    BotWorkOrder,
    CompanyFeed,
    ScoutDrop,
    SiteHealth,
)
from app.models.bug_report import (  # noqa: E402, F401
    BugReport,
    BugReportEvent,
    BugReportLink,
    BugReportShot,
)
from app.models.collection import Collection  # noqa: E402, F401
from app.models.custom_answer import CustomAnswer  # noqa: E402, F401
from app.models.detected_event import DetectedEvent  # noqa: E402, F401
from app.models.email_account import EmailAccount  # noqa: E402, F401
from app.models.email_folder_state import EmailFolderState  # noqa: E402, F401
from app.models.email_forward import EmailForward  # noqa: E402, F401
from app.models.email_scan_run import EmailScanRun  # noqa: E402, F401
from app.models.extension import (  # noqa: E402, F401
    ExtensionConnectRequest,
    ExtensionInstall,
    ExtensionInstallVersion,
    ExtensionToken,
)
from app.models.fill_record import FillBoxOutcome, FillRecord  # noqa: E402, F401
from app.models.generated_document import GeneratedDocument  # noqa: E402, F401
from app.models.job_listing import JobListing  # noqa: E402, F401
from app.models.letter_block import LetterBlock  # noqa: E402, F401
from app.models.meaning_vote import MeaningVote  # noqa: E402, F401
from app.models.notify import NotifyPrefs, PushSubscription  # noqa: E402, F401
from app.models.onboarding import UserOnboarding  # noqa: E402, F401
from app.models.page_recording import PageRecording  # noqa: E402, F401
from app.models.pipeline_stage import PipelineStage  # noqa: E402, F401
from app.models.resume import Resume  # noqa: E402, F401
from app.models.resume_block import ResumeBlock  # noqa: E402, F401
from app.models.resume_track import ResumeTrack  # noqa: E402, F401
from app.models.saved_job import SavedJob  # noqa: E402, F401
from app.models.saved_search import SavedSearch  # noqa: E402, F401
from app.models.scout import (  # noqa: E402, F401
    ScoutCapture,
    ScoutCompany,
    ScoutFinding,
    ScoutInstructionVersion,
    ScoutMission,
    ScoutPass,
    ScoutRun,
    ScoutRunEvent,
    ScoutTitle,
)
from app.models.skill_inventory import SkillInventory  # noqa: E402, F401
from app.models.skipped_site import SkippedSite  # noqa: E402, F401
from app.models.stage_change import StageChange  # noqa: E402, F401
from app.models.taught_field import TaughtField  # noqa: E402, F401
from app.models.title_link import TitleLink  # noqa: E402, F401
from app.models.usage import AppSetting, UsageCounter  # noqa: E402, F401
from app.models.user import User  # noqa: E402, F401
from app.models.work_follow_up import WorkFollowUp  # noqa: E402, F401

# The career profile's tables live with their package (spec 083); imported
# here so create_all and Alembic see them.
from app.profile.models import (  # noqa: E402, F401, I001
    FillMap,
    ProfileAnswer,
    ProfileAnswerHistory,
    ProfileCustomField,
    ProfileImportRun,
    ProfileMatcherShadow,
    ProfileMeaningPair,
    ProfileWording,
    SharedMeaningPair,
    SharedMeaningVote,
)

_ssn_events.register(Base)

__all__ = [
    "Base",
    "ApplicationProfile",
    "Bot",
    "BotWorkOrder",
    "CompanyFeed",
    "ScoutDrop",
    "SiteHealth",
    "NotifyPrefs",
    "PushSubscription",
    "BugReport",
    "BugReportEvent",
    "BugReportLink",
    "BugReportShot",
    "PageRecording",
    "CustomAnswer",
    "TaughtField",
    "DetectedEvent",
    "EmailAccount",
    "EmailForward",
    "User",
    "UserOnboarding",
    "UsageCounter",
    "AppSetting",
    "JobListing",
    "Collection",
    "PipelineStage",
    "SavedJob",
    "Resume",
    "ResumeBlock",
    "LetterBlock",
    "SkillInventory",
    "ResumeTrack",
    "GeneratedDocument",
    "SavedSearch",
    "ScoutCapture",
    "ScoutCompany",
    "ScoutFinding",
    "ScoutInstructionVersion",
    "ScoutMission",
    "ScoutPass",
    "ScoutRun",
    "ScoutRunEvent",
    "ScoutTitle",
    "SkippedSite",
]
