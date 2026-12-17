"""Email images — the admin picture library, its public serving URL, and the
message-marker contract that puts a picture inside a composed email.

An admin uploads a picture once (``POST /api/admin/email-images``) and it
becomes a library row. A composed message — the freeform send, a reply to
received email, or a campaign — then references it with a marker on its own
line::

    {{image:<url_token>}}

The shared renderer (``mail.render_custom_message_html``) swaps a marker line
for an ``<img>`` pointing at this module's public URL, so every send path gets
images with no per-caller logic and the message stays plain text everywhere it
is stored (see ``EmailImage`` in ``models.py`` for why the bytes live in
Postgres, and why deleting a row takes its URL down with it).

The serving endpoint is public and unauthenticated — a mail client fetching
the picture has no session — which is why the URL carries the row's
unguessable ``url_token`` rather than its integer id, and why nothing
sensitive may ever ride on this route. A token that no longer names a row
(the picture was deleted) serves a friendly placeholder instead of an error:
the recipient sees "the elves hid the photo", not a broken-image icon.
"""

import base64
import binascii
import logging
import re
import secrets
from collections.abc import Iterable
from functools import lru_cache
from pathlib import Path
from typing import NamedTuple

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from app.config import APP_BASE_URL, EMAIL_IMAGE_MAX_BYTES
from app.database import get_db
from app.models import EmailImage, User
from app.permissions import require_admin
from app.rate_limit import limiter
from app.response_builders import build_email_image_item, build_email_image_list, get_or_404, partial_update
from app.schemas import EmailImageCreate, EmailImageItem, EmailImageListResponse, EmailImageUpdate

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# The marker contract (shared with mail.render_custom_message_html)
# ---------------------------------------------------------------------------

# A line that is exactly this renders as the named library image. The token
# charset mirrors what url_token generates, so a stray brace or a typo'd token
# in an admin's prose is never mistaken for a marker.
IMAGE_MARKER_RE = re.compile(r"^\{\{image:([A-Za-z0-9_-]{6,64})\}\}$")

# Length of the generated url_token (secrets.token_urlsafe(16) → 22 chars).
URL_TOKEN_BYTES = 16


def extract_image_tokens(message: str) -> list[str]:
    """Marker tokens referenced by *message*, in order, deduped.

    Only whole-line markers count (see ``IMAGE_MARKER_RE``), and an empty
    message costs nothing — callers run this on every composed send and
    campaign write.
    """
    tokens: list[str] = []
    for line in message.replace("\r\n", "\n").split("\n"):
        match = IMAGE_MARKER_RE.match(line.strip())
        if match and match.group(1) not in tokens:
            tokens.append(match.group(1))
    return tokens


class ImageRef(NamedTuple):
    """One resolved marker: the absolute URL an email carries and the alt text
    a client shows when the picture is blocked."""

    url: str
    alt: str


def image_public_url(url_token: str) -> str:
    """The absolute URL a mail client fetches (emails have no site to resolve
    a relative path against)."""
    return f"{APP_BASE_URL}/api/email-images/{url_token}"


PLACEHOLDER_CONTENT_TYPE = "image/jpeg"


@lru_cache(maxsize=1)
def placeholder_bytes() -> bytes:
    """The 'picture unavailable' image a dead token serves (see
    ``get_email_image`` for why it's a 200 and not a 404)."""
    return (Path(__file__).parent / "email_image_placeholder.jpg").read_bytes()


def _refs_for_tokens(db: Session, tokens: list[str]) -> dict[str, ImageRef]:
    """One query for the tokens a message references; a token that names
    nothing is simply absent from the result."""
    if not tokens:
        return {}
    rows = db.query(EmailImage).filter(EmailImage.url_token.in_(tokens)).all()
    return {row.url_token: ImageRef(url=image_public_url(row.url_token), alt=row.label) for row in rows}


def image_refs_for_message(db: Session, message: str) -> dict[str, ImageRef]:
    """Resolve every marker in *message* that names a library row.

    The renderer drops a token that isn't in the result rather than raising —
    delivery must never break on content.
    """
    return _refs_for_tokens(db, extract_image_tokens(message))


def assert_message_images_exist(db: Session, message: str, *, exempt_tokens: Iterable[str] = ()) -> dict[str, ImageRef]:
    """422 when *message* references a token the library doesn't have, and
    return the resolved refs so a caller can render without a second query.

    Called at the write boundary — the freeform send, the reply, and campaign
    create/update — so a typo'd or stale marker is rejected while the admin
    can still fix it, instead of silently dropping a picture at send time.

    ``exempt_tokens`` skips tokens the caller vouches for — a campaign edit
    re-sends whatever the stored message already carried, so only newly
    inserted markers are checked there. An exempt token that is gone simply
    doesn't resolve, and the renderer drops it.
    """
    tokens = extract_image_tokens(message)
    refs = _refs_for_tokens(db, tokens)
    exempt = set(exempt_tokens)
    missing = [token for token in tokens if token not in refs and token not in exempt]
    if missing:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="This message references an image that is no longer in the library — remove it or insert a new one.",
        )
    return refs


# ---------------------------------------------------------------------------
# Upload validation — sniff the bytes, never trust the client
# ---------------------------------------------------------------------------

# (magic prefix, content type). PNG/JPEG/GIF/WebP only: these are pictures
# shown in an email, and a content type we can't confirm is a content type we
# won't serve.
_MAGIC_TYPES: tuple[tuple[bytes, str], ...] = (
    (b"\x89PNG\r\n\x1a\n", "image/png"),
    (b"\xff\xd8\xff", "image/jpeg"),
    (b"GIF87a", "image/gif"),
    (b"GIF89a", "image/gif"),
)


def sniff_content_type(data: bytes) -> str | None:
    """The image content type the bytes actually are, or None.

    WebP is matched by its RIFF/WEBP container (bytes 0-3 and 8-11) rather
    than a single prefix, since the rest of the container varies.
    """
    for prefix, content_type in _MAGIC_TYPES:
        if data.startswith(prefix):
            return content_type
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def decode_upload(data_base64: str) -> tuple[bytes, str]:
    """Decode an upload and sniff its type, enforcing the size cap and the
    picture allowlist. Returns the bytes and their sniffed content type.

    The declared content type is never consulted: what gets stored and served
    is what the bytes sniff to, so a file claiming ``image/png`` and carrying
    anything else is rejected rather than served with the wrong type.
    """
    try:
        data = base64.b64decode(data_base64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="The image data is not valid base64.") from None
    if not data:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="The image is empty.")
    if len(data) > EMAIL_IMAGE_MAX_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"That image is too large — the limit is {EMAIL_IMAGE_MAX_BYTES // (1024 * 1024)} MB.",
        )
    content_type = sniff_content_type(data)
    if content_type is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Only PNG, JPEG, GIF, and WebP images can be used in emails.",
        )
    return data, content_type


# ---------------------------------------------------------------------------
# Admin routes — the library
# ---------------------------------------------------------------------------

email_image_admin_router = APIRouter(
    prefix="/api/admin/email-images",
    tags=["admin-email-images"],
)


@email_image_admin_router.get("")
def list_email_images(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> EmailImageListResponse:
    """The library, newest first."""
    return build_email_image_list(db)


@email_image_admin_router.post("", status_code=201)
@limiter.limit("20/minute")
def create_email_image(
    request: Request,
    body: EmailImageCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> EmailImageItem:
    """Upload one picture. 413 over the size cap, 422 on anything that isn't a
    PNG/JPEG/GIF/WebP."""
    data, content_type = decode_upload(body.data_base64)
    image = EmailImage(
        url_token=secrets.token_urlsafe(URL_TOKEN_BYTES),
        label=body.label,
        content_type=content_type,
        size_bytes=len(data),
        data=data,
        created_by=admin.id,
    )
    db.add(image)
    db.commit()
    db.refresh(image)
    logger.info("Admin %s uploaded email image (id=%s, %s, %s bytes)", admin.id, image.id, image.content_type, image.size_bytes)
    return build_email_image_item(image, created_by_name=admin.display_name)


@email_image_admin_router.patch("/{image_id}")
def update_email_image(
    image_id: int,
    body: EmailImageUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> EmailImageItem:
    """Relabel a library image (the bytes, type, and URL never change)."""
    image = get_or_404(db, EmailImage, image_id, "Image not found")
    partial_update(image, body)
    db.commit()
    db.refresh(image)
    logger.info("Admin %s updated email image (id=%s)", admin.id, image_id)
    created_by_name = None
    if image.created_by is not None:
        uploader = db.query(User).filter(User.id == image.created_by, User.deleted_at.is_(None)).first()
        created_by_name = uploader.display_name if uploader else None
    return build_email_image_item(image, created_by_name=created_by_name)


@email_image_admin_router.delete("/{image_id}", status_code=204)
def delete_email_image(
    image_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> Response:
    """Delete a picture from the library.

    A hard delete: an admin who uploaded the wrong file — a family's house
    number, a child's face — can take it down at the origin. The row's URL
    stops serving the bytes and switches to the friendly placeholder (see
    ``get_email_image``), and a message that still carries the marker renders
    without the picture (the renderer drops a token that names nothing).

    The honest caveat: this retracts the picture from every fetch that
    happens *after* the delete — but a mail client (or its provider's image
    proxy) that fetched the bytes earlier keeps its own copy, and no header
    can take that back. Deleting is damage control, not amnesia.
    """
    image = get_or_404(db, EmailImage, image_id, "Image not found")
    db.delete(image)
    db.commit()
    logger.info("Admin %s deleted email image (id=%s)", admin.id, image_id)
    return Response(status_code=204)


# ---------------------------------------------------------------------------
# Public route — the bytes behind a marker
# ---------------------------------------------------------------------------

email_image_public_router = APIRouter(tags=["email-images"])


@email_image_public_router.get("/api/email-images/{url_token}")
def get_email_image(url_token: str, db: Session = Depends(get_db)) -> Response:
    """Serve one library picture — no auth, by design.

    A mail client (often Google's image proxy, not the recipient's browser)
    fetches this when the email is opened, and it has no session. The
    unguessable token is the access control: it is generated with
    ``secrets`` and never rotates, so it cannot be enumerated or guessed, and
    it reveals only the picture itself.

    Two cache policies, because the two outcomes have opposite lifetimes:

    *A live picture* is served ``Cache-Control: no-cache`` — every open
    revalidates against the origin, so a picture deleted after the email went
    out stops appearing as soon as a client refetches (Gmail's proxy honors
    this). The cost is a Postgres read per open, which this app's traffic
    makes cheap; the alternative (a year-long immutable cache) would pin
    deleted pictures in proxy caches for a year.

    *A dead token* serves the placeholder with a 200 and a long immutable
    cache: a token is never reused (re-uploading creates a new one), so a
    dead token's response can never change again — and a 200 rather than a
    404 is what makes mail clients render the placeholder instead of giving
    up and showing a broken-image icon.

    Neither policy reaches a proxy that already holds the bytes — Apple
    Mail's privacy protection, for one, fetches at delivery time, before
    anyone reads. Deletion retracts from here on, not from the past.

    No rate limiter, deliberately: the fetches come from mail providers'
    image proxies — large shared pools of IPs that no per-client limit could
    distinguish from abuse without blocking legitimate recipients.
    """
    image = db.query(EmailImage).filter(EmailImage.url_token == url_token).first()
    if image is None:
        return Response(
            content=placeholder_bytes(),
            media_type=PLACEHOLDER_CONTENT_TYPE,
            headers={"Cache-Control": "public, max-age=31536000, immutable"},
        )
    return Response(
        content=image.data,
        media_type=image.content_type,
        headers={"Cache-Control": "no-cache"},
    )
