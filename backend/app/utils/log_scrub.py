"""No log line ever carries a Social Security number (spec 092, widened by
spec 093).

Every log record made in this process, by any logger (the app's, uvicorn's,
SQLAlchemy's), passes through here as it is made: its message, the values
passed beside it (``extra=``), and the text of any exception it carries have
anything that is a Social Security number replaced by "[removed]": the
dashed shape, a masked one, a number beside its words, and nine digits
standing by themselves (``ssn_guard.scrub_out``); text written in a code
("%2D" for a dash, as an access log prints an address) is read as what it
stands for. A database error loses the row Postgres prints with it
("DETAIL: Failing row contains (...)"). Warnings are made log records too.
Installed once at start (``app.main``); always on, with no switch.

Why at the record, not at a handler: the app sets up no handlers of its own,
so there is no one place a line is written. A record is made exactly once.
"""

from __future__ import annotations

import logging
import re
import traceback

from app.services.ssn_guard import scrub_deep, scrub_out

_installed = False
# What a record always has: everything else on it came from ``extra=``.
_OWN = frozenset(logging.makeLogRecord({}).__dict__) | {
    "message",
    "asctime",
    "taskName",
}
# What Postgres adds to an error: the whole failing row, or the values of a
# key ("DETAIL:  Failing row contains (...)", "Key (answer)=(...)").
_DETAIL = re.compile(
    r"\n?[ \t]*DETAIL:.*?(?=\n[ \t]*(?:HINT|CONTEXT|\[SQL|\(Background)|\Z)", re.S
)


def no_row_detail(text: str) -> str:
    """A database error's text without the row Postgres printed with it."""
    return _DETAIL.sub("", text) if "DETAIL:" in text else text


def _text(value: str) -> str:
    return scrub_out(no_row_detail(value))


def _clean(record: logging.LogRecord) -> logging.LogRecord:
    try:
        message = record.getMessage()
        clean = _text(message)
        if clean != message:
            record.msg, record.args = clean, None
        elif record.args:
            # The message is clean; the values it was made from stay on the
            # record (a JSON formatter prints them): the same scrub.
            args = scrub_deep(record.args, out=True)
            if args != record.args:
                record.args = args
        if record.exc_info and not record.exc_text:
            text = "".join(traceback.format_exception(*record.exc_info)).rstrip("\n")
            clean = _text(text)
            if clean != text:
                # Formatters use this text when it is already there. The
                # exception itself is let go, so nothing prints it again as
                # it was.
                record.exc_text = clean
                record.exc_info = None
        elif record.exc_text:
            record.exc_text = _text(record.exc_text)
        for key, value in list(record.__dict__.items()):
            if key in _OWN or value is None or isinstance(value, bool | int | float):
                continue
            fixed = (
                _text(value) if isinstance(value, str) else scrub_deep(value, out=True)
            )
            if fixed is not value and fixed != value:
                record.__dict__[key] = fixed
    except Exception:  # noqa: BLE001, S110 - a log line never breaks the app
        pass
    return record


def warnings_captured() -> bool:
    """Are Python warnings turned into log records (so they pass here)?"""
    return getattr(logging, "_warnings_showwarning", None) is not None


def install() -> None:
    """Wrap the record factory (once), and make warnings log records."""
    global _installed
    if _installed:
        return
    _installed = True
    made = logging.getLogRecordFactory()

    def factory(*args, **kwargs) -> logging.LogRecord:
        return _clean(made(*args, **kwargs))

    logging.setLogRecordFactory(factory)
    # ``extra=`` is put on a record after the factory made it: the same
    # check once more, when the logger hands the finished record on.
    make = logging.Logger.makeRecord

    def make_record(self, *args, **kwargs) -> logging.LogRecord:
        return _clean(make(self, *args, **kwargs))

    logging.Logger.makeRecord = make_record  # type: ignore[method-assign]
    logging.captureWarnings(True)
