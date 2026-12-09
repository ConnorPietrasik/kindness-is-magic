"""Mock mailbox (plaintext IMAP4rev1 + control API) for the dev/e2e stack.

Runs as the ``imap-mock`` compose service (python:3.14-slim, stdlib only) so
the backend's received-email ingestion (``backend/app/received_emails.py``)
and the admin inbox UI are fully testable without real mailbox credentials —
the committed .env points MAIL_IMAP_HOST at this service with
MAIL_IMAP_SSL=false (plaintext; TLS is deliberately not implemented, the
backend only talks to the mock over the compose network).

Two listeners:

* **IMAP server** (``MOCK_IMAP_PORT``, default 1143, compose-internal) —
  exactly the subset of RFC 3501 the poller's imap-tools client uses:
  greeting, CAPABILITY, LOGIN (any credentials — no mailbox is involved),
  SELECT INBOX, NOOP, UID SEARCH, UID FETCH (``BODY.PEEK[]`` /
  ``BODY.PEEK[HEADER]``), LOGOUT. State-changing UID commands (STORE, COPY,
  MOVE, EXPUNGE) are refused with BAD, so a future client change (e.g. a
  poller that starts marking messages seen) surfaces loudly instead of
  passing silently.
* **Control API** (``MOCK_CONTROL_PORT``, default 8932, published to the
  host so the Playwright suite can seed the mailbox):

  - ``GET  /__control/health``        — liveness probe (message count)
  - ``POST /__control/messages``      — seed one message object or a list;
                                        fields: from_email (required),
                                        from_name, to_email, subject
                                        (omitted → no Subject header at
                                        all — the no-subject display path),
                                        message_id (auto-generated when
                                        missing), text, html, tag
  - ``POST /__control/reset?tag=X``   — delete that tag's messages (no tag
                                        = clear everything)
  - ``GET  /__control/messages?tag=X``— dump messages (debug)

Control calls are scoped by a ``tag`` (spec file name), like the zeffy mock:
the suite runs fully parallel, so each spec seeds/resets only its own
messages. The IMAP side ignores tags — every message is in the one shared
mailbox, and specs assert their own rows (unique subjects/senders).

UIDs are seeded from the wall clock and strictly increase, so a restarted
mock never hands out a UID at or below the backend's persisted watermark
(``email_inbox_state.last_uid`` survives DB-stack restarts while the mock's
memory does not) — messages would otherwise be filtered as "already seen".

Messages live in memory only — the stack's DB is wiped regularly and the
mock restarts with the stack, so nothing is persisted.
"""

import json
import os
import re
import socketserver
import threading
import time
import uuid
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import format_datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

IMAP_PORT = int(os.environ.get("MOCK_IMAP_PORT", "1143"))
CONTROL_PORT = int(os.environ.get("MOCK_CONTROL_PORT", "8932"))

CAPABILITIES = "IMAP4rev1"

# ---------------------------------------------------------------------------
# Shared mailbox state
# ---------------------------------------------------------------------------

_lock = threading.Lock()
# Each message: {"uid": int, "tag": str | None, "raw": bytes}
_messages: list[dict] = []
# Wall-clock-seeded, strictly increasing: see the module docstring.
_last_uid = int(time.time())


def _next_uid() -> int:
    """Caller holds ``_lock``. Strictly increasing across restarts (time-based)."""
    global _last_uid
    _last_uid = max(_last_uid + 1, int(time.time()))
    return _last_uid


def build_raw_message(spec: dict) -> bytes:
    """One seeded-message spec -> RFC 822 bytes (multipart/alternative when both parts given)."""
    msg = EmailMessage()
    msg["Date"] = format_datetime(datetime.now(timezone.utc))
    from_email = spec["from_email"]
    from_name = (spec.get("from_name") or "").strip()
    msg["From"] = f"{from_name} <{from_email}>" if from_name else from_email
    msg["To"] = spec.get("to_email") or "donotreply@example.org"
    # No coercion to a placeholder subject: omitting "subject" leaves the
    # message with no Subject header at all, so specs can exercise the
    # clients' no-subject path ("(no subject)" in the inbox UI).
    subject = spec.get("subject")
    if subject is not None:
        msg["Subject"] = subject
    msg["Message-ID"] = spec.get("message_id") or f"<{uuid.uuid4().hex}@imap-mock.e2e>"
    text = spec.get("text") or ""
    html = spec.get("html")
    if html:
        msg.set_content(text)
        msg.add_alternative(html, subtype="html")
    else:
        msg.set_content(text)
    return msg.as_bytes()


# ---------------------------------------------------------------------------
# IMAP server
# ---------------------------------------------------------------------------


def _parse_uid_set(spec: str) -> list[int]:
    """A UID SET ('101', '1,2', '1:3', '5:*') -> sorted unique uids.

    ``*`` as a range end means the highest UID currently in the mailbox —
    never a sentinel like 2**62, whose ``range()`` would make this loop
    (and the connection it serves) hang. Anything else that doesn't parse
    (a non-numeric bound) matches nothing rather than widening to a range
    a real client would never send.
    """
    with _lock:
        max_uid = max((m["uid"] for m in _messages), default=0)
    uids: set[int] = set()
    for part in spec.split(","):
        if ":" in part:
            start_s, _, end_s = part.partition(":")
            if not start_s.isdigit():
                continue
            if end_s == "*":
                end = max_uid
            elif end_s.isdigit():
                end = int(end_s)
            else:
                continue
            uids.update(range(int(start_s), end + 1))
        elif part.isdigit():
            uids.add(int(part))
    return sorted(uids)


def _search_uids(args: list[str]) -> list[int]:
    """Evaluate the search criteria imap-tools puts after ``UID SEARCH``.

    The poller sends ``CHARSET US-ASCII ALL`` (baseline) and
    ``CHARSET US-ASCII UID <n>:*`` (above the watermark); anything else
    matches nothing rather than guessing.
    """
    criteria = " ".join(args)
    criteria = re.sub(r"(?i)^CHARSET\s+\S+\s*", "", criteria).strip()
    with _lock:
        all_uids = sorted(m["uid"] for m in _messages)
    if criteria.upper() == "ALL":
        return all_uids
    match = re.fullmatch(r"(?i)UID\s+(\d+):\*", criteria)
    if match:
        return [u for u in all_uids if u >= int(match.group(1))]
    match = re.fullmatch(r"(?i)UID\s+\*\s+(\d+)", criteria)
    if match:
        return [u for u in all_uids if u <= int(match.group(1))]
    match = re.fullmatch(r"(?i)UID\s+(\d+)", criteria)
    if match:
        return [u for u in all_uids if u == int(match.group(1))]
    return []


class ImapHandler(socketserver.BaseRequestHandler):
    def setup(self) -> None:
        self._closing = False

    def _send(self, line: str) -> None:
        self.request.sendall(line.encode("utf-8", "replace") + b"\r\n")

    def _ok(self, tag: str, text: str) -> None:
        self._send(f"{tag} OK [{text}] completed.")

    def handle(self) -> None:
        self._send(f"* OK [CAPABILITY {CAPABILITIES}] kindness imap mock ready")
        rfile = self.request.makefile("rb")
        while not self._closing:
            line = rfile.readline()
            if not line:
                break
            text = line.decode("utf-8", "replace").strip()
            if not text:
                continue
            tag, _, rest = text.partition(" ")
            self._command(tag, rest.strip())
        try:
            self.request.close()
        except OSError:
            pass

    def _command(self, tag: str, command: str) -> None:
        parts = command.split(" ", 1)
        name = parts[0].upper()
        args = parts[1].split(" ") if len(parts) > 1 else []
        if name == "CAPABILITY":
            self._send(f"* CAPABILITY {CAPABILITIES}")
            self._ok(tag, "CAPABILITY")
        elif name == "LOGIN":
            # Any credentials accepted — the mock holds no real mailbox.
            self._ok(tag, "LOGIN")
        elif name in ("SELECT", "EXAMINE"):
            with _lock:
                count = len(_messages)
                next_uid = _last_uid + 1
            self._send(f"* {count} EXISTS")
            self._send("* 0 RECENT")
            self._send("* OK [UIDVALIDITY 1] UIDs valid")
            self._send(f"* OK [UIDNEXT {next_uid}] Predicted next UID")
            self._ok(tag, f"[READ-WRITE] {name}")
        elif name == "NOOP":
            self._ok(tag, "NOOP")
        elif name in ("CLOSE", "UNSELECT"):
            self._ok(tag, name)
        elif name == "LOGOUT":
            self._send("* BYE kindness imap mock logging out")
            self._ok(tag, "LOGOUT")
            self._closing = True
        elif name == "UID":
            self._uid_command(tag, args)
        else:
            self.request.sendall(f"{tag} BAD Unknown command {name}\r\n".encode())

    def _uid_command(self, tag: str, args: list[str]) -> None:
        if not args:
            self.request.sendall(f"{tag} BAD Missing UID subcommand\r\n".encode())
            return
        sub, rest = args[0].upper(), args[1:]
        if sub == "SEARCH":
            uids = _search_uids(rest)
            self._send("* SEARCH " + " ".join(str(u) for u in uids) if uids else "* SEARCH")
            self._ok(tag, "SEARCH")
        elif sub == "FETCH":
            self._uid_fetch(tag, rest)
        elif sub in ("STORE", "COPY", "MOVE", "EXPUNGE"):
            # The poller fetches with mark_seen=False and never mutates the
            # mailbox; a state-changing command means the client changed.
            self.request.sendall(f"{tag} BAD {sub} not supported by the mock\r\n".encode())
        else:
            self.request.sendall(f"{tag} BAD Unsupported UID subcommand {sub}\r\n".encode())

    def _uid_fetch(self, tag: str, args: list[str]) -> None:
        if not args:
            self.request.sendall(f"{tag} BAD FETCH needs a UID set\r\n".encode())
            return
        uids = _parse_uid_set(args[0])
        items = " ".join(args[1:]).upper()
        header_only = "BODY.PEEK[HEADER" in items or "BODY[HEADER" in items
        if not (header_only or "BODY.PEEK[]" in items or "BODY[]" in items):
            self.request.sendall(f"{tag} BAD Unsupported FETCH items\r\n".encode())
            return
        with _lock:
            by_uid = {m["uid"]: m for m in _messages}
        for seq, uid in enumerate(uids, start=1):
            message = by_uid.get(uid)
            if message is None:
                continue
            raw: bytes = message["raw"]
            section = "BODY[]"
            payload = raw
            if header_only:
                head, _, _ = raw.partition(b"\r\n\r\n")
                payload = head + b"\r\n\r\n"
                section = "BODY[HEADER]"
            # Literal syntax: the {size} introducer ends the response line,
            # the payload follows, then ")" completes the untagged response.
            self._send(f"* {seq} FETCH (FLAGS () UID {uid} RFC822.SIZE {len(raw)} {section} {{{len(payload)}}}")
            self.request.sendall(payload)
            self.request.sendall(b"\r\n)\r\n")
        self._ok(tag, "FETCH")


class ImapServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


# ---------------------------------------------------------------------------
# Control API
# ---------------------------------------------------------------------------


class ControlHandler(BaseHTTPRequestHandler):
    def log_message(self, *args) -> None:  # silence per-request stderr logging
        pass

    def _json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/__control/health":
            with _lock:
                count = len(_messages)
            self._json(200, {"status": "ok", "messages": count})
        elif parsed.path == "/__control/messages":
            tag = (parse_qs(parsed.query).get("tag") or [None])[0]
            with _lock:
                messages = [
                    {
                        "uid": m["uid"],
                        "tag": m["tag"],
                        "subject": _header_of(m["raw"], "Subject"),
                        "from": _header_of(m["raw"], "From"),
                    }
                    for m in _messages
                    if tag is None or m["tag"] == tag
                ]
            self._json(200, {"messages": messages})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        length = int(self.headers.get("Content-Length") or 0)
        raw_body = self.rfile.read(length) if length else b""
        if parsed.path == "/__control/messages":
            try:
                payload = json.loads(raw_body or b"{}")
            except json.JSONDecodeError:
                self._json(400, {"error": "invalid JSON"})
                return
            specs = payload if isinstance(payload, list) else [payload]
            if any(not isinstance(spec, dict) or not spec.get("from_email") for spec in specs):
                self._json(400, {"error": "each message must be an object with a from_email"})
                return
            uids = []
            with _lock:
                for spec in specs:
                    _messages.append(
                        {
                            "uid": _next_uid(),
                            "tag": spec.get("tag"),
                            "raw": build_raw_message(spec),
                        }
                    )
                    uids.append(_messages[-1]["uid"])
            self._json(200, {"uids": uids})
        elif parsed.path == "/__control/reset":
            tag = (parse_qs(parsed.query).get("tag") or [None])[0]
            with _lock:
                before = len(_messages)
                _messages[:] = [m for m in _messages if tag is None or m["tag"] != tag]
                removed = before - len(_messages)
            self._json(200, {"removed": removed})
        else:
            self._json(404, {"error": "not found"})


def _header_of(raw: bytes, name: str) -> str:
    from email import message_from_bytes

    return str(message_from_bytes(raw)[name] or "")


# ---------------------------------------------------------------------------


def main() -> None:
    imap_server = ImapServer(("0.0.0.0", IMAP_PORT), ImapHandler)
    threading.Thread(target=imap_server.serve_forever, daemon=True).start()
    control_server = ThreadingHTTPServer(("0.0.0.0", CONTROL_PORT), ControlHandler)
    print(f"imap-mock listening: IMAP :{IMAP_PORT} (plaintext), control :{CONTROL_PORT}", flush=True)
    try:
        control_server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
