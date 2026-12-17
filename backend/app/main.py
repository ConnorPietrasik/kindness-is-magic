import asyncio
import contextlib
import contextvars
import fcntl
import json
import logging
import os
import re
import sys
import time
import uuid
from collections.abc import Generator
from datetime import datetime, timezone

from fastapi import Depends, FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.encoders import jsonable_encoder
from fastapi.middleware.cors import CORSMiddleware
from slowapi.errors import RateLimitExceeded
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.auth import PASSWORD_MAX_LENGTH, get_password_hash, validate_production_secrets
from app.config import APP_BASE_URL
from app.database import MAX_OVERFLOW, POOL_SIZE, get_db
from app.deadlines import deadline_checks_loop
from app.email_campaigns import campaign_worker_loop
from app.payments import claim_expiry_loop, zeffy_payment_sync_loop
from app.received_emails import received_email_poll_loop
from app.models import User, UserRole, default_display_name_from_email


# ---------------------------------------------------------------------------
# Logging — structured JSON to stdout, and (when LOG_DIR is set) to a
# persistent file on the bind-mounted /logs volume
# ---------------------------------------------------------------------------

# Rotation / retention settings for the persistent log file (see
# configure_logging). The byte budget (LOG_FILE_MAX_BYTES ×
# (LOG_FILE_BACKUP_COUNT + 1) = 260 MB raw) is deliberately larger than a
# full LOG_RETENTION_DAYS of expected volume: the rotation handler deletes
# by count and the startup sweep by time, and whichever runs out first wins.
LOG_FILE_NAME = "app.jsonl"
LOG_FILE_MAX_BYTES = 10 * 1024 * 1024
LOG_FILE_BACKUP_COUNT = 25
LOG_RETENTION_DAYS_DEFAULT = 60

# Filenames of rotated logs: app.jsonl.<n>, gzipped to app.jsonl.<n>.gz by
# the rotation handler. The live file and the handler's lock file
# (.__app.jsonl.lock) never match — pruning can only touch rotations.
_ROTATED_LOG_NAME = re.compile(rf"^{re.escape(LOG_FILE_NAME)}\.\d+(\.gz)?$")

# Standard LogRecord attributes — everything else on a record (i.e. anything
# passed via ``extra=``) is a custom field and gets its own top-level JSON
# key (audit call sites rely on this; see the ``event`` fields below).
_RESERVED_LOG_ATTRS = frozenset(vars(logging.LogRecord("name", 0, "path", 0, None, None, None)).keys())


class JsonFormatter(logging.Formatter):
    """Emit one JSON object per log line.

    Every line carries ``ts``, ``level``, ``logger`` and ``msg``; the request
    context keys are attached when present; and any other non-standard record
    attributes (i.e. everything passed via ``extra=``) are copied into the
    payload as top-level keys, so audit lines carry machine-greppable fields
    (``event``, ``wish_id``, ``from_assignee``, ...).

    Usage (stdout — Docker's json-file driver captures it; CI reads it on
    e2e failure):

        docker logs backend     # human-readable
        docker logs backend | jq '.level == "ERROR"'  # filter

    Usage (persistent file, when LOG_DIR is set — prod mounts ./logs/backend):

        jq 'select(.event == "wish_assigned")' logs/backend/app.jsonl*
    """

    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
        }
        # Attach request context when available (from middleware)
        for _key in ("request_id", "user_id", "user_role", "method", "path", "status_code", "duration_ms"):
            val = getattr(record, _key, None)
            if val is not None:
                payload[_key] = val
        # Attach exception info when present
        if record.exc_info and record.exc_info[0] is not None:
            payload["exc"] = self.formatException(record.exc_info)
        # Attach custom record attributes (``extra=``) as top-level keys
        for key, value in record.__dict__.items():
            if key not in _RESERVED_LOG_ATTRS and key not in payload:
                payload[key] = value
        return json.dumps(payload, default=str)


# Context vars so any module can include request/user info in its logs.
# Defined before the filter below (and before any logging is configured) so
# the filter's references resolve even for records logged at import time.
_request_id_ctx = contextvars.ContextVar("request_id", default="-")
_user_id_ctx = contextvars.ContextVar("user_id", default="-")


class _RequestContextFilter(logging.Filter):
    """Auto-inject request_id and user_id from context vars into every log record.

    This means any logger.info() call made during request handling automatically
    includes the correlation ID and authenticated user — no code changes needed
    in route handlers.
    """

    name = "request_context"

    def filter(self, record: logging.LogRecord) -> bool:
        # Only set if not already present (middleware sets its own)
        if not hasattr(record, "request_id"):
            record.request_id = _request_id_ctx.get("-")
        if not hasattr(record, "user_id"):
            record.user_id = _user_id_ctx.get("-")
        return True


def configure_logging() -> None:
    """Configure root logging: structured JSON to stdout, plus a file.

    - stdout is always attached: ``docker logs`` is the live view for the
      container's lifetime, and CI captures it on e2e failure.
    - When ``LOG_DIR`` is set, a second handler writes the same lines to a
      single shared ``<LOG_DIR>/app.jsonl`` via
      ``ConcurrentRotatingFileHandler`` — the file lives on a host bind
      mount, so it survives deploys. The handler is multiprocess-safe (prod
      runs 2 uvicorn workers, each creating its own instance at import) and
      gzips its rotations.
    - A LOG_DIR that can't be created logs a warning and falls back to
      stdout only — a logging misconfiguration must never take the app down.

    Re-invocable: previously attached managed handlers are removed first
    (tests reconfigure with a fresh LOG_DIR).
    """
    root = logging.getLogger()
    for handler in list(root.handlers):
        if getattr(handler, "_kism_managed", False):
            root.removeHandler(handler)

    root.setLevel(getattr(logging, os.getenv("LOG_LEVEL", "INFO").upper(), logging.INFO))

    formatter = JsonFormatter()
    stdout_handler = logging.StreamHandler(sys.stdout)
    stdout_handler.setFormatter(formatter)
    stdout_handler.addFilter(_RequestContextFilter())
    stdout_handler._kism_managed = True  # type: ignore[attr-defined]
    root.addHandler(stdout_handler)

    log_dir = (os.getenv("LOG_DIR") or "").strip() or None
    if log_dir:
        try:
            os.makedirs(log_dir, exist_ok=True)
        except OSError as exc:
            logging.getLogger(__name__).warning("LOG_DIR %s is not usable (%s) — logging to stdout only", log_dir, exc)
            log_dir = None
    if log_dir:
        from concurrent_log_handler import ConcurrentRotatingFileHandler

        file_handler = ConcurrentRotatingFileHandler(
            os.path.join(log_dir, LOG_FILE_NAME),
            maxBytes=LOG_FILE_MAX_BYTES,
            backupCount=LOG_FILE_BACKUP_COUNT,
            use_gzip=True,
        )
        file_handler.setFormatter(formatter)
        file_handler.addFilter(_RequestContextFilter())
        file_handler._kism_managed = True  # type: ignore[attr-defined]
        root.addHandler(file_handler)

    # Silence noisy third-party loggers at INFO unless explicitly asked
    # slowapi logs ERROR when key_func returns None (dev/e2e rate-limit skip)
    for _quiet in ("uvicorn.access", "watchfiles"):
        logging.getLogger(_quiet).setLevel(logging.WARNING)
    logging.getLogger("slowapi").setLevel(logging.CRITICAL)


def _prune_rotated_log_files(log_dir: str, retention_days: int) -> None:
    """Delete rotated log files in *log_dir* older than the retention window.

    The rotation handler deletes by count (LOG_FILE_BACKUP_COUNT); this
    deletes by time, so disk usage is bounded both ways and a month-old
    assignment history is still greppable. Only files named exactly like a
    rotation (``app.jsonl.<n>`` or ``app.jsonl.<n>.gz``) are touched — the
    live file, the handler's lock file (``.__app.jsonl.lock``) and anything
    else in the directory are left alone.
    """
    cutoff = time.time() - retention_days * 86400
    for entry in os.scandir(log_dir):
        if not _ROTATED_LOG_NAME.match(entry.name) or not entry.is_file():
            continue
        try:
            if entry.stat().st_mtime < cutoff:
                os.unlink(entry.path)
        except OSError as exc:
            logger.warning("Could not prune rotated log file %s: %s", entry.name, exc)


configure_logging()

logger = logging.getLogger(__name__)
logger.info("database pool: size=%d max_overflow=%d", POOL_SIZE, MAX_OVERFLOW)


# ---------------------------------------------------------------------------
# Request logging middleware — audit trail (who, what, when)
# ---------------------------------------------------------------------------


# Mail clients' image proxies fetch a library picture on every open, from
# shared IP pools and with no session, so logging them would bury the audit
# trail in machine traffic that identifies no one. Everything else is logged.
_AUDIT_SKIP_PREFIXES = ("/api/email-images/",)


async def log_request_middleware(request: Request, call_next):
    """Log every HTTP request as a JSON line to stdout.

    Captures: request_id, user_id and user_role (from JWT cookie),
    method, path, status_code, and duration_ms. Adds X-Request-ID to
    every response.

    Unhandled exceptions re-raise out of call_next before ServerErrorMiddleware
    (above this middleware) sends the 500, so the audit line is emitted in the
    except branch.

    No database writes — the handlers (stdout always, file when LOG_DIR is
    set) do the rest.
    """
    request_id = uuid.uuid4().hex[:16]
    token = _request_id_ctx.set(request_id)
    # The scope dict also reaches the layers above this middleware — the
    # catch-all handler runs there, outside these context vars. Stow the id
    # there so its response and error line stay correlated (see
    # generic_exception_handler).
    request.scope["request_id"] = request_id

    # Extract user from JWT cookie (no DB hit). No email in logs — PII
    # minimization: the actor is the user_id; look the email up in the DB if
    # it ever matters.
    user_id = "-"
    user_role = "-"
    access_token = request.cookies.get("access_token")
    if access_token:
        try:
            from app.auth import decode_access_token

            payload = decode_access_token(access_token)
            user_id = payload.get("sub", "-") or "-"
            user_role = payload.get("role", "-") or "-"
            _user_id_ctx.set(str(user_id))
        except Exception:
            pass  # token invalid; log as anonymous

    skip_audit = request.url.path.startswith(_AUDIT_SKIP_PREFIXES)

    def _log_request(status_code: int, duration_ms: float) -> None:
        if skip_audit:
            return
        logger.log(
            logging.ERROR if status_code >= 500 else logging.WARNING if status_code >= 400 else logging.INFO,
            "Request",
            extra={
                "request_id": request_id,
                "user_id": user_id,
                "user_role": user_role,
                "method": request.method,
                "path": request.url.path,
                "status_code": status_code,
                "duration_ms": duration_ms,
            },
        )

    start = datetime.now(timezone.utc)
    try:
        response = await call_next(request)
    except Exception:
        # Log the audit line (mirroring the 500 that ServerErrorMiddleware
        # will send above us) and propagate.
        _log_request(500, round((datetime.now(timezone.utc) - start).total_seconds() * 1000, 1))
        raise
    finally:
        _request_id_ctx.reset(token)

    duration_ms = round((datetime.now(timezone.utc) - start).total_seconds() * 1000, 1)
    response.headers["X-Request-ID"] = request_id
    _log_request(response.status_code, duration_ms)
    return response


# ---------------------------------------------------------------------------
# Lifespan: seed bootstrap admin on startup
# ---------------------------------------------------------------------------


# With `uvicorn --workers N` the lifespan runs once per worker process, so
# one-shot side effects (bootstrap seed, daily deadline task) must run in
# exactly one worker. A non-blocking flock on a container-local file elects a
# leader; the lock is held for the leader's lifetime (released when its fd
# closes at shutdown). The path is read at call time so tests can point it
# at a unique temp file (conftest's _env_isolation does this).
_LEADER_LOCK_DEFAULT = "/tmp/kism_leader.lock"


def _try_acquire_leader_lock() -> int | None:
    """Return an fd holding the leader lock, or None if another worker holds it."""
    path = os.environ.get("LIFESPAN_LOCK_PATH") or _LEADER_LOCK_DEFAULT
    fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o644)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(fd)
        return None
    return fd


@contextlib.asynccontextmanager
async def lifespan(app: FastAPI) -> Generator[None, None, None]:
    """Seed bootstrap admin user on startup and start the daily deadline-check task.

    One-shot side effects run only in the leader worker (see
    _try_acquire_leader_lock); the other workers skip them.
    """
    from sqlalchemy.exc import ProgrammingError, OperationalError

    # Fail closed before serving a single request: the built-in dev JWT keys
    # are public in the repository, so a non-DEBUG process running with them
    # would let anyone forge admin sessions. Runs in every worker (before
    # leader election) so no worker can serve while a sibling refuses to start.
    validate_production_secrets()

    leader_fd = _try_acquire_leader_lock()
    deadline_task: asyncio.Task | None = None
    expiry_task: asyncio.Task | None = None
    campaign_task: asyncio.Task | None = None
    sync_task: asyncio.Task | None = None
    received_task: asyncio.Task | None = None

    if leader_fd is not None:
        # Prune rotated log files past the retention window — leader-only
        # so the two workers don't race, and failures are swallowed:
        # housekeeping must never break startup (retried at next start).
        log_dir = (os.getenv("LOG_DIR") or "").strip()
        if log_dir:
            try:
                _prune_rotated_log_files(log_dir, int(os.getenv("LOG_RETENTION_DAYS") or LOG_RETENTION_DAYS_DEFAULT))
            except Exception as exc:  # noqa: BLE001
                logger.warning("Rotated-log prune failed (will retry at next start): %s", exc)

        db = None
        try:
            db = next(get_db())

            # -------------------------------------------------------------
            # Bootstrap admin user (only if env vars is set)
            # -------------------------------------------------------------
            admin_email = (os.environ.get("ADMIN_EMAIL") or "").strip().lower()
            admin_password = os.environ.get("ADMIN_PASSWORD")
            if admin_email and admin_password:
                existing = db.query(User).filter(User.email == admin_email).first()
                if not existing:
                    password_bytes = admin_password.encode("utf-8")
                    if len(password_bytes) > PASSWORD_MAX_LENGTH:
                        logger.error(
                            "ADMIN_PASSWORD is %d bytes in UTF-8 but bcrypt only "
                            "supports %d — bootstrap admin user was NOT created. "
                            "Shorten the env var and restart.",
                            len(password_bytes),
                            PASSWORD_MAX_LENGTH,
                        )
                    else:
                        admin = User(
                            email=admin_email,
                            hashed_password=get_password_hash(admin_password),
                            role=UserRole.admin,
                            display_name=default_display_name_from_email(admin_email),
                            referrer_id=None,
                            family_id=None,
                        )
                        db.add(admin)
                        db.commit()
                        logger.info("Bootstrap admin user created.")

        except (ProgrammingError, OperationalError) as exc:
            logger.warning(
                "Database error during startup seed — skipping: %s",
                exc,
            )
        except Exception as exc:
            logger.error(
                "Unexpected error during startup seed — skipping: %s",
                exc,
                exc_info=True,
            )
        finally:
            if db:
                db.close()

        # Daily deadline checks — runs once on startup (catching any cutoffs
        # missed while the app was down), then daily at 09:00 UTC (01:00 Pacific).
        # Disabled in tests via DISABLE_BACKGROUND_TASKS: the app lifespan runs
        # per test, and a past-dated enforced row created by a test would let
        # the task run the batches on the shared test DB mid-suite, racing the
        # tests' own state assertions.
        if not os.environ.get("DISABLE_BACKGROUND_TASKS"):
            deadline_task = asyncio.create_task(deadline_checks_loop())
            logger.info("Daily deadline-check task started.")
            # Hourly expiry sweep for unpaid cash claims — runs once on
            # startup (catching any claims that lapsed while the app was
            # down), then hourly. Same DISABLE_BACKGROUND_TASKS opt-out as
            # the deadline loop (tests exercise run_claim_expiry directly).
            expiry_task = asyncio.create_task(claim_expiry_loop())
            logger.info("Hourly claim-expiry task started.")
            # Hourly Zeffy payment mirror sync — the webhook upsert is the
            # instant path; this catches missed deliveries and backfills
            # history on first run (see zeffy_payment_sync_loop).
            sync_task = asyncio.create_task(zeffy_payment_sync_loop())
            logger.info("Hourly Zeffy-payment sync task started.")
            # Email campaign delivery — one campaign email per cycle, paced
            # by EMAIL_CAMPAIGN_INTERVAL_SECONDS (see email_campaigns.py).
            campaign_task = asyncio.create_task(campaign_worker_loop())
            logger.info("Email campaign worker started.")
            # Received-email ingestion — polls the org mailbox over IMAP and
            # mirrors new mail into received_emails (see received_emails.py).
            received_task = asyncio.create_task(received_email_poll_loop())
            logger.info("Received-email poll task started.")
    else:
        logger.info("Not the leader worker — skipping startup seed and background tasks.")

    try:
        yield
    finally:
        for task in (deadline_task, expiry_task, campaign_task, sync_task, received_task):
            if task is not None:
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await task
        if leader_fd is not None:
            os.close(leader_fd)  # releases the flock


app = FastAPI(lifespan=lifespan)

# Register request logging middleware (wraps all routes)
app.middleware("http")(log_request_middleware)

# ---------------------------------------------------------------------------
# Rate limiting
# ---------------------------------------------------------------------------
from app.rate_limit import limiter  # noqa: E402

app.state.limiter = limiter


@app.exception_handler(RateLimitExceeded)
async def rate_limit_handler(request: Request, exc: RateLimitExceeded):
    """Return rate-limit errors with `detail` key so the frontend displays them."""
    response = JSONResponse(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        content={"detail": f"Rate limit exceeded. {exc.detail}"},
    )
    logger.warning("Rate limit exceeded", extra={"event": "rate_limited", "detail": str(exc.detail)})
    _view_limit = getattr(request.state, "view_rate_limit", None)
    if _view_limit is not None:
        response = limiter._inject_headers(response, _view_limit)
    return response


# ---------------------------------------------------------------------------
# CORS — required for HttpOnly cookie auth from a different origin
# ---------------------------------------------------------------------------
_cors_origins = [APP_BASE_URL]
if os.environ.get("DEBUG", "false").lower() == "true":
    _cors_origins.append("http://localhost")
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------------------------
# Global exception handlers
# ---------------------------------------------------------------------------


@app.exception_handler(SQLAlchemyError)
async def sqlalchemy_exception_handler(request: Request, exc: SQLAlchemyError):
    """Catch all SQLAlchemy errors (IntegrityError, OperationalError, etc.)
    and return a generic 500 — never leak DB internals to the client."""
    logger.error("Database error: %s", exc, exc_info=True)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "An internal database error occurred"},
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """Return structured Pydantic validation errors as 422.

    Uses ``jsonable_encoder`` so that nested exception objects inside the
    ``ctx`` field (e.g. the ValueError from our email validator) are
    serialized to strings instead of raising TypeError. The per-field
    errors are also logged (``event="validation_error"``) so the persisted
    log explains *why* a 422 happened — request_id/user_id are
    auto-injected by the context filter.
    """
    detail = [f"{'.'.join(str(part) for part in error['loc'])}: {error['msg']}" for error in exc.errors()]
    logger.warning("Request validation failed", extra={"event": "validation_error", "detail": detail})
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content=jsonable_encoder({"detail": exc.errors()}),
    )


@app.exception_handler(Exception)
async def generic_exception_handler(request: Request, exc: Exception):
    """Catch-all for any unhandled exception — return 500 without stack traces.

    Runs under ServerErrorMiddleware, above log_request_middleware, so the
    request context vars aren't visible here. The middleware stows the
    request_id in the shared scope dict so this response and error line stay
    correlated with the audit log.
    """
    request_id = request.scope.get("request_id")
    logger.error(
        "Unexpected error: %s",
        exc,
        exc_info=True,
        extra={"request_id": request_id} if request_id else None,
    )
    response = JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "An unexpected error occurred"},
    )
    if request_id:
        response.headers["X-Request-ID"] = request_id
    return response


# ---------------------------------------------------------------------------
# Include auth routes
# ---------------------------------------------------------------------------
from app.auth_routes import router as auth_router  # noqa: E402

app.include_router(auth_router)

# ---------------------------------------------------------------------------
# Include admin routes (Phase 1)
# ---------------------------------------------------------------------------
from app.admin_referrers import referrer_admin_router  # noqa: E402
from app.admin_families import family_admin_router  # noqa: E402
from app.admin_people import people_admin_router  # noqa: E402
from app.admin_users import csv_admin_router, user_admin_router  # noqa: E402
from app.admin_invites import invite_admin_router  # noqa: E402
from app.admin_wishes import admin_wishes_router  # noqa: E402
from app.admin_emails import email_admin_router  # noqa: E402
from app.admin_campaigns import campaign_admin_router  # noqa: E402
from app.email_images import email_image_admin_router  # noqa: E402
from app.admin_deadlines import deadline_admin_router  # noqa: E402
from app.admin_zeffy import zeffy_admin_router  # noqa: E402
from app.admin_thank_you import thank_you_admin_router  # noqa: E402

app.include_router(referrer_admin_router)
app.include_router(family_admin_router)
app.include_router(people_admin_router)
app.include_router(csv_admin_router)
app.include_router(user_admin_router)
app.include_router(invite_admin_router)
app.include_router(admin_wishes_router)
app.include_router(email_admin_router)
app.include_router(campaign_admin_router)
app.include_router(email_image_admin_router)
app.include_router(deadline_admin_router)
app.include_router(zeffy_admin_router)
app.include_router(thank_you_admin_router)

# ---------------------------------------------------------------------------
# Include self-service routes (Phase 3)
# ---------------------------------------------------------------------------
from app.referrer_routes import router as referrer_router  # noqa: E402
from app.family_routes import router as family_router  # noqa: E402
from app.people_routes import router as people_router  # noqa: E402

app.include_router(referrer_router)
app.include_router(family_router)
app.include_router(people_router)

# ---------------------------------------------------------------------------
# Include public family resource routes
# ---------------------------------------------------------------------------
from app.families_routes import router as families_router  # noqa: E402

app.include_router(families_router)

# ---------------------------------------------------------------------------
# Include public deadline routes
# ---------------------------------------------------------------------------
from app.deadlines_routes import router as deadlines_router  # noqa: E402

app.include_router(deadlines_router)

# ---------------------------------------------------------------------------
# Include the public email-image serving route (the library's admin CRUD
# rides the admin router above — see email_images.py for why this half is
# unauthenticated)
# ---------------------------------------------------------------------------
from app.email_images import email_image_public_router  # noqa: E402

app.include_router(email_image_public_router)

# ---------------------------------------------------------------------------
# Include Zeffy webhook (public; the primary automatic payment apply path)
# ---------------------------------------------------------------------------
from app.zeffy_routes import router as zeffy_router  # noqa: E402

app.include_router(zeffy_router)

# ---------------------------------------------------------------------------
# Include purchaser self-service routes
# ---------------------------------------------------------------------------
from app.purchaser_routes import purchaser_router  # noqa: E402

app.include_router(purchaser_router)

# ---------------------------------------------------------------------------
# Include delivery self-service routes
# ---------------------------------------------------------------------------
from app.delivery_routes import delivery_router  # noqa: E402

app.include_router(delivery_router)

# ---------------------------------------------------------------------------
# Include donor / claim-capable routes
# ---------------------------------------------------------------------------
from app.donor_routes import claims_admin_router, router as donor_router  # noqa: E402

app.include_router(donor_router)
app.include_router(claims_admin_router)


# ---------------------------------------------------------------------------
# Existing routes
# ---------------------------------------------------------------------------


@app.get("/api/health")
def health_check(db: Session = Depends(get_db)):
    """Liveness check that also proves the app can reach the database."""
    db.execute(text("SELECT 1"))
    return {"status": "ok"}
