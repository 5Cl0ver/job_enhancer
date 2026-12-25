"""No log line ever carries a Social Security number (spec 092).

Every log record made in this process, by any logger (the app's, uvicorn's,
SQLAlchemy's), passes through here as it is made: its message, and the text
of any exception it carries, have anything shaped like a Social Security
number replaced by "[removed]". Installed once at start (``app.main``);
always on, with no switch.

Why at the record, not at a handler: the app sets up no handlers of its own,
so there is no one place a line is written. A record is made exactly once.
"""

from __future__ import annotations

import logging
import traceback

from app.services.ssn_guard import scrub_ssn

_installed = False


def _clean(record: logging.LogRecord) -> logging.LogRecord:
    try:
        message = record.getMessage()
        clean = scrub_ssn(message)
        if clean != message:
            record.msg, record.args = clean, None
        if record.exc_info and not record.exc_text:
            text = "".join(traceback.format_exception(*record.exc_info)).rstrip("\n")
            clean = scrub_ssn(text)
            if clean != text:
                # Formatters use this text when it is already there.
                record.exc_text = clean
        elif record.exc_text:
            record.exc_text = scrub_ssn(record.exc_text)
    except Exception:  # noqa: BLE001, S110 - a log line never breaks the app
        pass
    return record


def install() -> None:
    """Wrap the record factory (once)."""
    global _installed
    if _installed:
        return
    _installed = True
    made = logging.getLogRecordFactory()

    def factory(*args, **kwargs) -> logging.LogRecord:
        return _clean(made(*args, **kwargs))

    logging.setLogRecordFactory(factory)
