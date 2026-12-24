"""scripts/mark_sent.py: a re-run after a partial failure only sends what is left."""

from __future__ import annotations

import importlib
import json
import sys
from pathlib import Path
from types import ModuleType
from typing import Any

import httpx
import pytest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"


@pytest.fixture
def script(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> ModuleType:
    monkeypatch.syspath_prepend(str(SCRIPTS))
    module = importlib.import_module("mark_sent")
    monkeypatch.setattr(module, "pending_file", lambda label: tmp_path / f"pending-{label}.json")
    monkeypatch.setattr(module, "secret", lambda: b"k")
    return module


def test_rerun_after_partial_failure_sends_only_the_rest(
    script: ModuleType, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    path = tmp_path / "pending-cp-02.json"
    path.write_text(json.dumps({"account_label": "cp-02", "usernames": ["synthetic-a", "synthetic-b", "synthetic-c"]}))
    sent: list[str] = []
    fail_on = {"synthetic-b"}

    def post(url: str, body: bytes, key: bytes) -> httpx.Response:
        username = json.loads(body)["usernames"][0]
        if username in fail_on:
            return httpx.Response(502, json={"ok": False, "error": "synthetic"})
        sent.append(username)
        return httpx.Response(200, json={"ok": True, "marked": 1, "missing": 0})

    monkeypatch.setattr(script, "post", post)
    argv = ["mark_sent.py", "--worker-url", "https://worker.example.test", "--account", "cp-02"]
    monkeypatch.setattr(sys, "argv", argv)

    assert script.main() == 1
    assert sent == ["synthetic-a"]
    saved: dict[str, Any] = json.loads(path.read_text())
    assert saved["usernames"] == ["synthetic-b", "synthetic-c"]

    fail_on.clear()
    capsys.readouterr()
    assert script.main() == 0
    assert sent == ["synthetic-a", "synthetic-b", "synthetic-c"]
    assert not path.exists()
    assert "ya no estaban en cola" not in capsys.readouterr().out


def test_already_sent_is_done_and_missing_survives_a_network_error(
    script: ModuleType, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    path = tmp_path / "pending-cp-02.json"
    names = ["synthetic-a", "synthetic-gone", "synthetic-b", "synthetic-c"]
    path.write_text(json.dumps({"account_label": "cp-02", "usernames": names}))
    network_down = {"synthetic-b"}

    def post(url: str, body: bytes, key: bytes) -> httpx.Response:
        username = json.loads(body)["usernames"][0]
        if username in network_down:
            raise SystemExit("No pude conectar con el worker (ConnectError).")
        if username == "synthetic-gone":
            return httpx.Response(200, json={"ok": True, "marked": 0, "already_sent": 0, "missing": 1})
        if username == "synthetic-a":  # marked by an earlier run whose answer was lost
            return httpx.Response(200, json={"ok": True, "marked": 0, "already_sent": 1, "missing": 0})
        return httpx.Response(200, json={"ok": True, "marked": 1, "already_sent": 0, "missing": 0})

    monkeypatch.setattr(script, "post", post)
    argv = ["mark_sent.py", "--worker-url", "https://worker.example.test", "--account", "cp-02"]
    monkeypatch.setattr(sys, "argv", argv)

    assert script.main() == 1
    first = capsys.readouterr()
    assert "synthetic-gone" in first.out and "synthetic-a" not in first.out
    saved: dict[str, Any] = json.loads(path.read_text())
    assert saved["usernames"] == ["synthetic-b", "synthetic-c"] and saved["missing"] == ["synthetic-gone"]

    network_down.clear()
    assert script.main() == 0
    out = capsys.readouterr().out
    assert "1 ya no estaban en cola" in out and "synthetic-gone" in out and "synthetic-a" not in out
    assert not path.exists()
