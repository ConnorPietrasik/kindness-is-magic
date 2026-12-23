"""Email images — the picture library (admin uploads plus family thank-you
uploads), its public serving URL, and the ``{{image:<url_token>}}`` marker
contract.

A composed message references library pictures with a marker line;
``mail.render_custom_message_html`` swaps it for an ``<img>`` at the public
URL, so messages stay plain text wherever they are stored. Serving is public
and unauthenticated — the URL carries the row's unguessable ``url_token``
(not the integer id) and nothing sensitive may ever ride on this route. A
token that no longer names a row serves a friendly placeholder.

Family thank-you uploads ride the same table with ``family_id`` set; their
bytes go through ``strip_image_metadata`` before storage (phone photos embed
GPS EXIF). The admin library path stores bytes as-is.
"""

import base64
import binascii
import io
import logging
import re
import secrets
from collections.abc import Iterable
from functools import lru_cache
from pathlib import Path
from typing import NamedTuple

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from PIL import Image, ImageOps
from sqlalchemy.orm import Session

from app.config import APP_BASE_URL, EMAIL_IMAGE_MAX_BYTES
from app.database import get_db
from app.models import EMAIL_IMAGE_LABEL_MAX_LENGTH, EmailImage, Family, User
from app.permissions import require_admin
from app.rate_limit import limiter
from app.response_builders import build_email_image_item, build_email_image_list, get_or_404, partial_update
from app.schemas import EmailImageCreate, EmailImageItem, EmailImageListResponse, EmailImageUpdate

logger = logging.getLogger(__name__)


# The marker contract (shared with mail.render_custom_message_html)

# A line exactly this renders as the named library image; the token charset
# mirrors url_token generation so prose is never mistaken for a marker.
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


def _image_alt(row: EmailImage) -> str:
    """Alt text for a rendered marker.

    Family thank-you uploads never use ``label`` here: it is admin-facing
    (an admin rename may put the family name in it), and donor anonymity
    forbids the name reaching a donor's email. The family's own note is
    safe; without one, a generic label.
    """
    if row.family_id is not None:
        return (row.note or "Thank-you photo")[:EMAIL_IMAGE_LABEL_MAX_LENGTH]
    return row.label


def _refs_for_tokens(db: Session, tokens: list[str]) -> dict[str, ImageRef]:
    """One query for the tokens a message references; a token that names
    nothing is simply absent from the result."""
    if not tokens:
        return {}
    rows = db.query(EmailImage).filter(EmailImage.url_token.in_(tokens)).all()
    return {row.url_token: ImageRef(url=image_public_url(row.url_token), alt=_image_alt(row)) for row in rows}


def image_refs_for_message(db: Session, message: str) -> dict[str, ImageRef]:
    """Resolve every marker in *message* that names a library row.

    The renderer drops a token that isn't in the result rather than raising —
    delivery must never break on content.
    """
    return _refs_for_tokens(db, extract_image_tokens(message))


def assert_message_images_exist(db: Session, message: str, *, exempt_tokens: Iterable[str] = ()) -> dict[str, ImageRef]:
    """422 when *message* references tokens the library doesn't have; returns the
    resolved refs so a caller renders without a second query.

    Called at the write boundary so a stale marker is rejected while the admin
    can still fix it. ``exempt_tokens`` skips tokens the caller vouches for (a
    campaign edit checks only newly inserted markers).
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


# Upload validation — sniff the bytes, never trust the client

# (magic prefix, content type) — unconfirmable content types are not served.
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


# ``info`` entries Pillow's savers re-emit verbatim (EXIF, XMP, ICC profile,
# free-text comments) — the carriers that must go. Frame timing and
# transparency live in other ``info`` keys and stay.
_METADATA_INFO_KEYS = ("icc_profile", "exif", "xmp", "comment", "xml:com.adobe.xmp")


def _strip_info(im: Image.Image) -> None:
    """Drop metadata carriers from *im* before re-encoding."""
    for key in _METADATA_INFO_KEYS:
        im.info.pop(key, None)
    if hasattr(im, "text"):
        im.text = {}


def _webp_is_lossless(data: bytes) -> bool:
    """Whether a WebP's frames are VP8L (lossless) rather than VP8 (lossy).

    Simple WebP names the frame type in its first chunk; extended/animated
    WebP nests it inside the first ANMF's frame header. Unparseable bytes
    fall back to lossy — the decode that follows refuses them anyway.
    """
    try:
        if data[:4] != b"RIFF" or data[8:12] != b"WEBP":
            return False
        pos = 12
        while pos + 8 <= len(data):
            chunk_id = data[pos : pos + 4]
            size = int.from_bytes(data[pos + 4 : pos + 8], "little")
            payload = pos + 8
            if chunk_id == b"VP8L":
                return True
            if chunk_id == b"VP8 ":
                return False
            if chunk_id == b"ANMF":
                # 16-byte frame header, then the nested chunk's FourCC.
                return data[payload + 16 : payload + 20] == b"VP8L"
            pos = payload + size + (size & 1)
    except Exception:
        pass
    return False


def strip_image_metadata(data: bytes) -> bytes:
    """Re-encode *data* without any of its metadata (EXIF, XMP, ICC, text chunks).

    Family thank-you uploads come from phones and cameras whose EXIF can carry
    GPS coordinates; what gets stored and served must not. The EXIF
    orientation is applied to the pixels first (dropping the tag alone would
    leave phone photos sideways). Animation survives (frames and their
    per-frame timing ride along in each frame's info and the savers pick them
    up from there). A lossless WebP stays lossless and a lossy one re-encodes
    at quality 90 — re-encoding must not degrade what was uploaded. Bytes
    that sniff as an image but Pillow can't decode are refused rather than
    stored raw.
    """
    try:
        with Image.open(io.BytesIO(data)) as im:
            fmt = im.format
            if fmt is None:
                raise ValueError("unrecognized image format")
            save_kwargs: dict[str, object] = {"format": fmt}
            if fmt == "JPEG":
                save_kwargs["quality"] = 90
            elif fmt == "WEBP":
                if _webp_is_lossless(data):
                    save_kwargs["lossless"] = True
                else:
                    save_kwargs["quality"] = 90
            out = io.BytesIO()
            if getattr(im, "n_frames", 1) > 1:
                frames: list[Image.Image] = []
                while True:
                    frame = ImageOps.exif_transpose(im.copy())
                    _strip_info(frame)
                    frames.append(frame)
                    try:
                        im.seek(im.tell() + 1)
                    except EOFError:
                        break
                frames[0].save(out, save_all=True, append_images=frames[1:], **save_kwargs)
            else:
                cleaned = ImageOps.exif_transpose(im)
                _strip_info(cleaned)
                cleaned.save(out, **save_kwargs)
            return out.getvalue()
    except HTTPException:
        raise
    except Exception as exc:  # any Pillow failure on sniffable-but-broken bytes
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="That image could not be read — try a different file.",
        ) from exc


# Admin routes — the library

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
    family_name = None
    if image.family_id is not None:
        family = db.get(Family, image.family_id)
        family_name = family.family_name if family else None
    return build_email_image_item(image, created_by_name=created_by_name, family_name=family_name)


@email_image_admin_router.delete("/{image_id}", status_code=204)
def delete_email_image(
    image_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> Response:
    """Hard-delete a picture: the row goes, its URL switches to the friendly
    placeholder, and messages still carrying the marker render without it.

    Damage control, not amnesia — a mail client that fetched the bytes earlier
    keeps its own copy; no header can take that back.
    """
    image = get_or_404(db, EmailImage, image_id, "Image not found")
    db.delete(image)
    db.commit()
    logger.info("Admin %s deleted email image (id=%s)", admin.id, image_id)
    return Response(status_code=204)


# Public route — the bytes behind a marker

email_image_public_router = APIRouter(tags=["email-images"])


@email_image_public_router.get("/api/email-images/{url_token}")
def get_email_image(url_token: str, db: Session = Depends(get_db)) -> Response:
    """Serve one library picture — no auth, by design (mail clients' image proxies
    have no session; the unguessable ``secrets``-generated token is the access
    control).

    Live pictures: ``no-cache``, so a deletion takes effect on the next refetch.
    Dead tokens: the placeholder with a 200 and a long immutable cache (tokens
    never rotate, and a 200 renders the placeholder instead of a broken-image
    icon). Neither reaches a proxy that already holds the bytes.

    No rate limiter: mail providers' shared IP pools can't be told from abuse
    without blocking legitimate recipients.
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
