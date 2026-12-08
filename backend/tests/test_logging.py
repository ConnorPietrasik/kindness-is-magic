"""Tests for the logging configuration in app.main.

Covers: configure_logging() (stdout always; file handler only when LOG_DIR is
set; idempotent reconfiguration; unusable LOG_DIR fallback), the JSON file
output (incl. ``extra=`` passthrough as top-level keys), and the rotated-file
retention prune.
"""

import json
import logging
import os
import time

import pytest


@pytest.fixture()
def managed_root(monkeypatch):
    """Isolate the root logger: restore its handlers/level after each test.

    configure_logging() attaches handlers to the root logger; without this,
    one test's file handler would leak into every later test (and write into
    a tmp dir pytest has already deleted).
    """
    root = logging.getLogger()
    saved_handlers = list(root.handlers)
    saved_level = root.level
    monkeypatch.delenv("LOG_DIR", raising=False)
    monkeypatch.delenv("LOG_RETENTION_DAYS", raising=False)
    yield
    root.handlers[:] = saved_handlers
    root.level = saved_level


def _configure():
    from app.main import configure_logging

    configure_logging()


def _root_file_handler():
    """Return the root logger's file handler (concurrent-log-handler) or None."""
    from concurrent_log_handler import ConcurrentRotatingFileHandler

    for handler in logging.getLogger().handlers:
        if isinstance(handler, ConcurrentRotatingFileHandler):
            return handler
    return None


class TestConfigureLogging:
    def test_no_file_handler_without_log_dir(self, managed_root):
        """LOG_DIR unset → stdout only (tests and bare uvicorn runs are untouched)."""
        _configure()
        assert _root_file_handler() is None
        assert any(isinstance(h, logging.StreamHandler) for h in logging.getLogger().handlers)

    def test_reconfigure_is_idempotent(self, managed_root, monkeypatch, tmp_path):
        """Calling configure_logging() twice must not duplicate managed handlers."""
        monkeypatch.setenv("LOG_DIR", str(tmp_path))
        _configure()
        count = len([h for h in logging.getLogger().handlers if getattr(h, "_kism_managed", False)])
        assert count == 2  # stdout + file
        _configure()
        assert len([h for h in logging.getLogger().handlers if getattr(h, "_kism_managed", False)]) == count

    def test_unusable_log_dir_falls_back_to_stdout(self, managed_root, monkeypatch, tmp_path, caplog):
        """A LOG_DIR that can't be created warns and continues stdout-only — no crash."""
        blocker = tmp_path / "blocker"
        blocker.write_text("not a directory")
        monkeypatch.setenv("LOG_DIR", str(blocker / "sub"))
        with caplog.at_level(logging.WARNING):
            _configure()
        assert _root_file_handler() is None
        assert any("stdout only" in record.message for record in caplog.records)


class TestFileOutput:
    def test_file_handler_writes_json_with_extra_passthrough(self, managed_root, monkeypatch, tmp_path):
        """A logged record lands in app.jsonl as JSON; extra= fields are top-level keys."""
        monkeypatch.setenv("LOG_DIR", str(tmp_path))
        _configure()
        handler = _root_file_handler()
        assert handler is not None
        assert handler.baseFilename == str(tmp_path / "app.jsonl")

        logging.getLogger("test.file_logging").info("hello %s", "world", extra={"event": "test_event", "wish_id": 42})
        handler.flush()

        lines = (tmp_path / "app.jsonl").read_text().strip().splitlines()
        payload = json.loads(lines[-1])
        assert payload["msg"] == "hello world"
        assert payload["level"] == "INFO"
        assert payload["event"] == "test_event"  # extra= passthrough
        assert payload["wish_id"] == 42
        assert payload["request_id"] == "-"  # context filter default outside a request
        assert payload["user_id"] == "-"
        assert "ts" in payload and "logger" in payload

    def test_rotates_with_gzip_backups(self, managed_root, monkeypatch, tmp_path):
        """Small maxBytes forces a rotation; the backup file is gzipped."""
        import gzip

        monkeypatch.setenv("LOG_DIR", str(tmp_path))
        _configure()
        handler = _root_file_handler()
        handler.maxBytes = 200  # force rotation after a few lines
        handler.flush()

        for i in range(10):
            logging.getLogger("test.file_logging").info("rotation test line %d", i)
        handler.flush()

        rotated = list(tmp_path.glob("app.jsonl.*"))
        assert rotated, "expected at least one rotated file"
        # Gzipped rotations end in .gz; verify one is valid gzip
        gz = [p for p in rotated if p.suffix == ".gz"]
        assert gz
        with gzip.open(gz[0], "rt") as f:
            assert "rotation test line" in f.read()


class TestPruneRotatedLogFiles:
    def test_prunes_only_old_rotated_files(self, managed_root, tmp_path):
        """Files older than the retention window are deleted — rotated files only."""
        from app.main import LOG_FILE_NAME, _prune_rotated_log_files

        main_file = tmp_path / LOG_FILE_NAME
        main_file.write_text("{}\n")
        old_rotated = tmp_path / f"{LOG_FILE_NAME}.1.gz"
        old_rotated.write_text("x")
        recent_rotated = tmp_path / f"{LOG_FILE_NAME}.2.gz"
        recent_rotated.write_text("x")
        # Shares the rotation prefix but is not a rotation (no numeric
        # suffix) — must survive pruning.
        old_prefix_match = tmp_path / f"{LOG_FILE_NAME}.backup"
        old_prefix_match.write_text("x")
        other_old = tmp_path / "unrelated.log"
        other_old.write_text("x")

        old_ts = time.time() - 70 * 86400  # past the 60-day window
        for path in (old_rotated, old_prefix_match, other_old):
            os.utime(path, (old_ts, old_ts))

        _prune_rotated_log_files(str(tmp_path), 60)

        assert not old_rotated.exists()
        assert recent_rotated.exists()
        assert main_file.exists()  # live file is never touched
        assert old_prefix_match.exists()  # prefix match, but not a rotation
        assert other_old.exists()  # foreign files are never touched
