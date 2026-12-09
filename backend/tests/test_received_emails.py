"""Tests for received-email ingestion: parsing, dedupe, watermark sync."""

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app import received_emails
from app.models import EmailInboxState, ReceivedEmail


class FakeAddress:
    def __init__(self, name: str, email: str):
        self.name = name
        self.email = email


def _msg(
    uid: int = 100,
    from_name: str = "Sender",
    from_email: str = "sender@example.com",
    to_email: str = "org@example.com",
    subject: str = "Hello",
    message_id: str = "<abc@example.com>",
    text: str | None = "plain body",
    html: str | None = "<p>html body</p>",
    date: datetime | None = None,
    auto_submitted: str | None = None,
    from_values="__default__",
):
    """A stand-in for an imap_tools MailMessage (only the used surface).

    ``from_values`` mirrors the library: a single FakeAddress (or None),
    ``to_values`` a tuple, and header values tuples like the real Headers.
    """
    headers = {"message-id": (message_id,), "from": (f"{from_name} <{from_email}>",)}
    if auto_submitted is not None:
        headers["auto-submitted"] = (auto_submitted,)
    return SimpleNamespace(
        uid=uid,
        headers=headers,
        from_values=FakeAddress(from_name, from_email) if from_values == "__default__" else from_values,
        to_values=(FakeAddress("", to_email),),
        subject=subject,
        text=text,
        html=html,
        date=date if date is not None else datetime(2026, 12, 8, 12, 0, tzinfo=timezone.utc),
    )


# ---------------------------------------------------------------------------
# parse_message
# ---------------------------------------------------------------------------


def test_parse_message_normal():
    parsed = received_emails.parse_message(_msg())
    assert parsed is not None
    assert parsed.uid == 100
    assert parsed.message_id == "<abc@example.com>"
    assert parsed.from_email == "sender@example.com"
    assert parsed.from_name == "Sender"
    assert parsed.to_email == "org@example.com"
    assert parsed.subject == "Hello"
    assert parsed.text_body == "plain body"
    assert parsed.html_body == "<p>html body</p>"
    assert parsed.received_at == datetime(2026, 12, 8, 12, 0, tzinfo=timezone.utc)


def test_parse_message_skips_own_sender(monkeypatch):
    monkeypatch.setattr(received_emails.mail, "MAIL_FROM", "org@example.com")
    assert received_emails.parse_message(_msg(from_email="org@example.com")) is None


def test_parse_message_skips_own_sender_with_display_name(monkeypatch):
    # MAIL_FROM may carry a display name — loop prevention must still match
    # the bare address, or every send mirrors back into the inbox.
    monkeypatch.setattr(received_emails.mail, "MAIL_FROM", "Kindness Is Magic <Org@Example.com>")
    assert received_emails.parse_message(_msg(from_email="org@example.com")) is None
    # A different sender is unaffected.
    assert received_emails.parse_message(_msg(from_email="other@example.com")) is not None


def test_parse_message_skips_auto_submitted():
    assert received_emails.parse_message(_msg(auto_submitted="auto-replied")) is None
    # "no" explicitly means not an auto-response — keep it.
    assert received_emails.parse_message(_msg(auto_submitted="no")) is not None


def test_parse_message_missing_message_id_falls_back_to_uid():
    parsed = received_emails.parse_message(_msg(uid=42, message_id=""))
    assert parsed is not None
    assert parsed.message_id == "uid-42"


def test_parse_message_no_usable_sender_is_skipped():
    msg = _msg(from_values=None)
    msg.headers["from"] = ("",)
    assert received_emails.parse_message(msg) is None


def test_parse_message_clamps_overlong_fields():
    parsed = received_emails.parse_message(_msg(subject="s" * 2000, from_email="x" * 400 + "@e.com", message_id="m" * 1500))
    assert parsed is not None
    assert len(parsed.subject) == 998
    assert len(parsed.from_email) == 320
    assert len(parsed.message_id) == 998


def test_parse_message_missing_date_falls_back_to_now():
    msg = _msg()
    msg.date = None
    parsed = received_emails.parse_message(msg)
    assert parsed is not None
    assert parsed.received_at is not None

    # imap-tools' parse_email_date returns a naive 1900-01-01 sentinel for
    # unparseable Date headers — that must not land in the table either.
    msg = _msg()
    msg.date = datetime(1900, 1, 1)
    parsed = received_emails.parse_message(msg)
    assert parsed is not None
    assert parsed.received_at.year > 1900


def test_parse_message_naive_date_is_read_as_utc():
    # A Date header without zone info parses naive — storing it as-is would
    # land in the timestamptz column in the DB session's timezone.
    msg = _msg()
    msg.date = datetime(2026, 12, 8, 12, 0)
    parsed = received_emails.parse_message(msg)
    assert parsed is not None
    assert parsed.received_at == datetime(2026, 12, 8, 12, 0, tzinfo=timezone.utc)


def test_parse_message_to_email_falls_back_to_org_address(monkeypatch):
    # No To: header — the recipient falls back to the org's own address so an
    # empty string can never land in the NOT NULL to_email column (the sync
    # loop only runs with MAIL_USERNAME set).
    monkeypatch.setattr(received_emails.mail, "MAIL_FROM", "")
    monkeypatch.setattr(received_emails.mail, "MAIL_USERNAME", "Org@Example.com")
    msg = _msg()
    msg.to_values = ()
    parsed = received_emails.parse_message(msg)
    assert parsed is not None
    assert parsed.to_email == "org@example.com"


# ---------------------------------------------------------------------------
# ingest_parsed_emails (dedupe + persistence)
# ---------------------------------------------------------------------------


def test_ingest_stores_and_dedupes(db):
    parsed = [
        received_emails.ParsedEmail(
            uid=1,
            message_id="<dup@example.com>",
            from_email="sender@example.com",
            from_name="Sender",
            to_email="org@example.com",
            subject="Hi",
            text_body="body",
            html_body=None,
            received_at=datetime(2026, 12, 8, tzinfo=timezone.utc),
        )
    ]
    assert received_emails.ingest_parsed_emails(db, parsed) == (1, None)
    # Same Message-ID again — nothing new.
    assert received_emails.ingest_parsed_emails(db, parsed) == (0, None)
    row = db.query(ReceivedEmail).one()
    assert row.from_email == "sender@example.com"
    assert row.read_at is None


def test_ingest_empty_list(db):
    assert received_emails.ingest_parsed_emails(db, []) == (0, None)


def test_ingest_reports_lowest_failed_uid(db, monkeypatch):
    parsed = [
        received_emails.ParsedEmail(
            uid=101,
            message_id="<a@x>",
            from_email="sender@example.com",
            from_name=None,
            to_email="org@example.com",
            subject=None,
            text_body=None,
            html_body=None,
            received_at=datetime(2026, 12, 8, tzinfo=timezone.utc),
        ),
        received_emails.ParsedEmail(
            uid=102,
            message_id="<b@x>",
            from_email="sender@example.com",
            from_name=None,
            to_email="org@example.com",
            subject=None,
            text_body=None,
            html_body=None,
            received_at=datetime(2026, 12, 8, tzinfo=timezone.utc),
        ),
    ]
    real_commit = db.commit
    calls = {"n": 0}

    def flaky_commit():
        calls["n"] += 1
        if calls["n"] == 1:  # the first message's commit fails
            raise RuntimeError("db down")
        real_commit()

    monkeypatch.setattr(db, "commit", flaky_commit)
    inserted, lowest_failed = received_emails.ingest_parsed_emails(db, parsed)
    # The second message still lands; the failed uid is reported for the
    # watermark cap.
    assert inserted == 1
    assert lowest_failed == 101
    assert [r.imap_uid for r in db.query(ReceivedEmail).all()] == [102]


# ---------------------------------------------------------------------------
# sync_received_emails (watermark + baseline)
# ---------------------------------------------------------------------------


@pytest.fixture
def fake_imap(monkeypatch):
    """Replace _fetch_messages with a scripted mailbox.

    The script maps watermark -> (messages, highest_uid); None watermark is
    the baseline poll. Calls are recorded.
    """
    calls: list[int | None] = []
    script: dict = {}

    def _fetch(since_uid):
        calls.append(since_uid)
        return script.get(since_uid, ([], 0))

    monkeypatch.setattr(received_emails, "_fetch_messages", _fetch)
    monkeypatch.setattr(received_emails.mail, "MAIL_USERNAME", "org@example.com")
    monkeypatch.setattr(received_emails.mail, "MAIL_PASSWORD", "pw")
    return calls, script


def test_sync_baseline_stores_nothing(db, fake_imap):
    calls, script = fake_imap
    script[None] = ([_msg(uid=500)], 500)
    assert received_emails.sync_received_emails(db) == 0
    state = db.get(EmailInboxState, 1)
    assert state.last_uid == 500
    assert db.query(ReceivedEmail).count() == 0
    # The baseline poll listed the whole mailbox.
    assert calls == [None]


def test_sync_poll_stores_new_and_advances_watermark(db, fake_imap):
    calls, script = fake_imap
    db.add(EmailInboxState(id=1, last_uid=100))
    db.commit()
    script[100] = ([_msg(uid=101, message_id="<a@x>"), _msg(uid=102, message_id="<b@x>")], 102)
    assert received_emails.sync_received_emails(db) == 2
    assert db.get(EmailInboxState, 1).last_uid == 102
    assert calls == [100]


def test_sync_skips_own_and_auto_messages_but_advances(db, fake_imap, monkeypatch):
    monkeypatch.setattr(received_emails.mail, "MAIL_FROM", "org@example.com")
    calls, script = fake_imap
    db.add(EmailInboxState(id=1, last_uid=100))
    db.commit()
    script[100] = (
        [
            _msg(uid=101, from_email="org@example.com", message_id="<own@x>"),
            _msg(uid=102, auto_submitted="auto-replied", message_id="<auto@x>"),
            _msg(uid=103, from_email="real@example.com", message_id="<real@x>"),
        ],
        103,
    )
    assert received_emails.sync_received_emails(db) == 1
    # Skipped UIDs still advance the watermark — never re-fetched.
    assert db.get(EmailInboxState, 1).last_uid == 103
    assert [r.message_id for r in db.query(ReceivedEmail).all()] == ["<real@x>"]


def test_sync_empty_poll_is_noop(db, fake_imap):
    calls, script = fake_imap
    db.add(EmailInboxState(id=1, last_uid=100))
    db.commit()
    script[100] = ([], 100)
    assert received_emails.sync_received_emails(db) == 0
    assert db.get(EmailInboxState, 1).last_uid == 100


def test_sync_unconfigured_mail_is_skipped(db, fake_imap, monkeypatch):
    calls, _ = fake_imap
    monkeypatch.setattr(received_emails.mail, "MAIL_USERNAME", "")
    assert received_emails.sync_received_emails(db) == 0
    assert calls == []


def test_sync_retry_on_failed_insert(db, fake_imap, monkeypatch):
    """A failed insert must not advance the watermark past the message —
    the next poll retries it (dedupe keeps the already-stored ones a no-op)."""
    calls, script = fake_imap
    db.add(EmailInboxState(id=1, last_uid=100))
    db.commit()
    script[100] = ([_msg(uid=101, message_id="<a@x>"), _msg(uid=102, message_id="<b@x>")], 102)

    real_commit = db.commit
    calls_n = {"n": 0}

    def flaky_commit():
        calls_n["n"] += 1
        if calls_n["n"] == 1:  # the first message's commit fails; later ones succeed
            raise RuntimeError("db down")
        real_commit()

    monkeypatch.setattr(db, "commit", flaky_commit)
    # First poll: uid 102 stores, uid 101 fails — the watermark stays at 100
    # (held below the failed message), not 102.
    assert received_emails.sync_received_emails(db) == 1
    assert db.get(EmailInboxState, 1).last_uid == 100

    # Second poll: retries from 100 — 101 stores, 102 dedupes, watermark
    # advances to 102.
    assert received_emails.sync_received_emails(db) == 1
    assert db.get(EmailInboxState, 1).last_uid == 102
    assert sorted(r.imap_uid for r in db.query(ReceivedEmail).all()) == [101, 102]
