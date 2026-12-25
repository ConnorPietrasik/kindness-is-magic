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


# Logging — structured JSON to stdout, and (when LOG_DIR is set) to a persistent file.

# The rotation byte budget deliberately exceeds a retention window's volume:
# rotation deletes by count, the startup sweep by time; whichever runs first wins.
LOG_FILE_NAME = "app.jsonl"
LOG_FILE_MAX_BYTES = 10 * 1024 * 1024
LOG_FILE_BACKUP_COUNT = 25
LOG_RETENTION_DAYS_DEFAULT = 60

_ROTATED_LOG_NAME = re.compile(rf"^{re.escape(LOG_FILE_NAME)}\.\d+(\.gz)?$")

_RESERVED_LOG_ATTRS = frozenset(vars(logging.LogRecord("name", 0, "path", 0, None, None, None)).keys())


class JsonFormatter(logging.Formatter):
    """Emit one JSON object per log line; ``extra=`` attributes become top-level keys."""

    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
        }
        for _key in ("request_id", "user_id", "user_role", "method", "path", "status_code", "duration_ms"):
            val = getattr(record, _key, None)
            if val is not None:
                payload[_key] = val
        if record.exc_info and record.exc_info[0] is not None:
            payload["exc"] = self.formatException(record.exc_info)
        for key, value in record.__dict__.items():
            if key not in _RESERVED_LOG_ATTRS and key not in payload:
                payload[key] = value
        return json.dumps(payload, default=str)


# Defined before the filter so records logged at import time still resolve it.
_request_id_ctx = contextvars.ContextVar("request_id", default="-")
_user_id_ctx = contextvars.ContextVar("user_id", default="-")


class _RequestContextFilter(logging.Filter):
    """Auto-inject request_id and user_id from context vars into every log record."""

    name = "request_context"

    def filter(self, record: logging.LogRecord) -> bool:
        if not hasattr(record, "request_id"):
            record.request_id = _request_id_ctx.get("-")
        if not hasattr(record, "user_id"):
            record.user_id = _user_id_ctx.get("-")
        return True


def configure_logging() -> None:
    """Configure root logging: JSON to stdout, plus a shared file when LOG_DIR is set.

    Re-invocable: managed handlers from a previous call are removed first.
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

    # slowapi logs ERROR when key_func returns None (dev/e2e rate-limit skip)
    for _quiet in ("uvicorn.access", "watchfiles"):
        logging.getLogger(_quiet).setLevel(logging.WARNING)
    logging.getLogger("slowapi").setLevel(logging.CRITICAL)


def _prune_rotated_log_files(log_dir: str, retention_days: int) -> None:
    """Delete rotated log files in *log_dir* older than the retention window."""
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


# Mail-client image proxies are anonymous machine traffic; logging them would
# bury the audit trail.
_AUDIT_SKIP_PREFIXES = ("/api/email-images/",)


async def log_request_middleware(request: Request, call_next):
    """Log every HTTP request as a JSON audit line; adds X-Request-ID to responses."""
    request_id = uuid.uuid4().hex[:16]
    token = _request_id_ctx.set(request_id)
    # The catch-all exception handler runs above this middleware, outside these
    # context vars; stow the id in the scope so its log line stays correlated.
    request.scope["request_id"] = request_id

    # No email in logs (PII minimization): the actor is the user_id.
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
        _log_request(500, round((datetime.now(timezone.utc) - start).total_seconds() * 1000, 1))
        raise
    finally:
        _request_id_ctx.reset(token)

    duration_ms = round((datetime.now(timezone.utc) - start).total_seconds() * 1000, 1)
    response.headers["X-Request-ID"] = request_id
    _log_request(response.status_code, duration_ms)
    return response


# One-shot side effects run in exactly one worker: a non-blocking flock on a
# container-local file elects the leader (path overridable for tests).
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
    """Seed the bootstrap admin and start background tasks (leader worker only)."""
    from sqlalchemy.exc import ProgrammingError, OperationalError

    # Fail closed: public dev JWT keys must never serve in non-DEBUG. Runs in
    # every worker so no sibling can serve while one refuses to start.
    validate_production_secrets()

    leader_fd = _try_acquire_leader_lock()
    deadline_task: asyncio.Task | None = None
    expiry_task: asyncio.Task | None = None
    campaign_task: asyncio.Task | None = None
    sync_task: asyncio.Task | None = None
    received_task: asyncio.Task | None = None

    if leader_fd is not None:
        # Leader-only so workers don't race; failures are swallowed and retried
        # at next start — housekeeping must never break startup.
        log_dir = (os.getenv("LOG_DIR") or "").strip()
        if log_dir:
            try:
                _prune_rotated_log_files(log_dir, int(os.getenv("LOG_RETENTION_DAYS") or LOG_RETENTION_DAYS_DEFAULT))
            except Exception as exc:  # noqa: BLE001
                logger.warning("Rotated-log prune failed (will retry at next start): %s", exc)

        db = None
        try:
            db = next(get_db())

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

        # Background loops each run once on startup (catching work missed
        # while the app was down), then on their own cadence.
        # DISABLE_BACKGROUND_TASKS keeps them off in tests: the lifespan runs
        # per test, and a past-dated enforced row would let the deadline task
        # mutate shared test-DB state mid-suite.
        if not os.environ.get("DISABLE_BACKGROUND_TASKS"):
            deadline_task = asyncio.create_task(deadline_checks_loop())
            logger.info("Daily deadline-check task started.")
            expiry_task = asyncio.create_task(claim_expiry_loop())
            logger.info("Hourly claim-expiry task started.")
            sync_task = asyncio.create_task(zeffy_payment_sync_loop())
            logger.info("Hourly Zeffy-payment sync task started.")
            campaign_task = asyncio.create_task(campaign_worker_loop())
            logger.info("Email campaign worker started.")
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

app.middleware("http")(log_request_middleware)

# Rate limiting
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


# CORS — required for HttpOnly cookie auth from a different origin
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


@app.exception_handler(SQLAlchemyError)
async def sqlalchemy_exception_handler(request: Request, exc: SQLAlchemyError):
    """Return a generic 500 — never leak DB internals to the client."""
    logger.error("Database error: %s", exc, exc_info=True)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "An internal database error occurred"},
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """Return structured Pydantic validation errors as 422."""
    detail = [f"{'.'.join(str(part) for part in error['loc'])}: {error['msg']}" for error in exc.errors()]
    logger.warning("Request validation failed", extra={"event": "validation_error", "detail": detail})
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content=jsonable_encoder({"detail": exc.errors()}),
    )


@app.exception_handler(Exception)
async def generic_exception_handler(request: Request, exc: Exception):
    """Catch-all 500 without stack traces; correlates via the scope-stowed request_id."""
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


# Routes

from app.auth_routes import router as auth_router  # noqa: E402

app.include_router(auth_router)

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
from app.admin_family_thanks import family_thanks_admin_router  # noqa: E402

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
app.include_router(family_thanks_admin_router)

from app.referrer_routes import router as referrer_router  # noqa: E402
from app.family_routes import router as family_router  # noqa: E402
from app.people_routes import router as people_router  # noqa: E402

app.include_router(referrer_router)
app.include_router(family_router)
app.include_router(people_router)

from app.families_routes import router as families_router  # noqa: E402

app.include_router(families_router)

from app.deadlines_routes import router as deadlines_router  # noqa: E402

app.include_router(deadlines_router)

# Unauthenticated image serving; the library's admin CRUD rides the admin router.
from app.email_images import email_image_public_router  # noqa: E402

app.include_router(email_image_public_router)

from app.zeffy_routes import router as zeffy_router  # noqa: E402

app.include_router(zeffy_router)

from app.purchaser_routes import purchaser_router  # noqa: E402

app.include_router(purchaser_router)

from app.delivery_routes import delivery_router  # noqa: E402

app.include_router(delivery_router)

from app.donor_routes import claims_admin_router, router as donor_router  # noqa: E402

app.include_router(donor_router)
app.include_router(claims_admin_router)


@app.get("/api/health")
def health_check(db: Session = Depends(get_db)):
    """Liveness check that also proves the app can reach the database."""
    db.execute(text("SELECT 1"))
    return {"status": "ok"}
