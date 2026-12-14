"""Tests for the email template gallery: GET /api/admin/emails/templates.

The registry itself is static (see ``app/email_examples.py``), so these check
the access rules, the payload's shape, and the one invariant that keeps the
gallery honest — every sendable email kind has an entry.
"""

import subprocess
import sys
from pathlib import Path

from fastapi.testclient import TestClient

from app.email_examples import EMAIL_TEMPLATES, TEMPLATE_KEYS_BY_KIND, _AUDIENCE_ORDER
from app.models import EmailKind
from tests.conftest import login_as

TEMPLATES_URL = "/api/admin/emails/templates"

# Freeform text, not templates: an admin's own message (single send or
# campaign) has no fixed body to show.
NON_TEMPLATE_KINDS = {EmailKind.custom_message, EmailKind.campaign}

_BRAND_HEADER = "Kindness Is Magic"
_UNSUBSCRIBE_FOOTER = "click here to unsubscribe"

_PAYLOAD_KEYS = {"key", "label", "kind", "audience", "trigger", "subject", "html", "include_unsubscribe_link", "notes"}


def test_admin_gets_every_template(test_client: TestClient, admin_user):
    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.get(TEMPLATES_URL)

    assert resp.status_code == 200
    payload = resp.json()
    assert len(payload["templates"]) == len(EMAIL_TEMPLATES)

    first = payload["templates"][0]
    assert set(first) == _PAYLOAD_KEYS
    assert first["key"] == EMAIL_TEMPLATES[0].key
    assert first["html"] == EMAIL_TEMPLATES[0].html


def test_non_admin_is_rejected(test_client: TestClient, referrer_user):
    login_as(test_client, "referrer@test.com", "RefPass1234!")
    assert test_client.get(TEMPLATES_URL).status_code == 403


def test_anonymous_is_rejected(test_client: TestClient):
    assert test_client.get(TEMPLATES_URL).status_code == 401


def test_every_sendable_kind_has_an_example():
    """A new email kind must show up in the gallery — this is the guard."""
    assert {t.kind for t in EMAIL_TEMPLATES} == set(EmailKind) - NON_TEMPLATE_KINDS


def test_templates_arrive_in_audience_groups():
    """Groups follow the program order; the sort is stable within a group."""
    ranks = [_AUDIENCE_ORDER.index(t.audience) for t in EMAIL_TEMPLATES]
    assert ranks == sorted(ranks)


def test_example_keys_are_unique():
    keys = [t.key for t in EMAIL_TEMPLATES]
    assert len(keys) == len(set(keys))


def test_kind_lookup_covers_the_registry():
    """The sent log's drill-in resolves a row's kind to gallery entries.

    Every template is reachable through its kind, every kind listed carries
    templates, and each group keeps gallery order — a new template missing
    from the lookup would leave those sends pointing nowhere.
    """
    assert set(TEMPLATE_KEYS_BY_KIND) == {t.kind for t in EMAIL_TEMPLATES}
    assert sum(len(keys) for keys in TEMPLATE_KEYS_BY_KIND.values()) == len(EMAIL_TEMPLATES)
    assert set().union(*TEMPLATE_KEYS_BY_KIND.values()) == {t.key for t in EMAIL_TEMPLATES}

    for kind, keys in TEMPLATE_KEYS_BY_KIND.items():
        assert keys == [t.key for t in EMAIL_TEMPLATES if t.kind == kind], kind
        # Freeform text is not templated — the log has nothing to link to.
        assert kind not in NON_TEMPLATE_KINDS, kind


def test_rendered_html_matches_the_send_wrapping():
    for template in EMAIL_TEMPLATES:
        assert template.html.startswith("<html>"), template.key
        assert _BRAND_HEADER in template.html, template.key
        assert (_UNSUBSCRIBE_FOOTER in template.html) is template.include_unsubscribe_link, template.key


def test_cli_writer_covers_every_template(tmp_path):
    """The offline script writes the same registry the endpoint serves."""
    backend_dir = Path(__file__).resolve().parents[1]
    result = subprocess.run(
        [sys.executable, str(backend_dir / "generate_email_examples.py"), "--output-dir", str(tmp_path)],
        capture_output=True,
        text=True,
        cwd=backend_dir,
    )
    assert result.returncode == 0, result.stderr

    assert {p.name for p in tmp_path.iterdir()} == {f"{t.key}.html" for t in EMAIL_TEMPLATES}
    for template in EMAIL_TEMPLATES:
        assert (tmp_path / f"{template.key}.html").read_text(encoding="utf-8") == template.html
