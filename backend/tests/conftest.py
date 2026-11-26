import dataclasses
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture
def opscon_bytes() -> bytes:
    return (FIXTURES / "OpsCon.sysml").read_bytes()


@pytest.fixture
def client(tmp_path, monkeypatch):
    from app import main
    monkeypatch.setattr(main, "settings", dataclasses.replace(main.settings, data_dir=tmp_path, max_upload_bytes=200_000))
    main.store.cache_clear()
    yield TestClient(main.app)
    main.store.cache_clear()


def extract(text: str, name: str = "t.sysml"):
    from app.parsers import get_parser
    from app.resolver import build_model
    raw = text.encode()
    return build_model(get_parser("tree-sitter").parse(text, name), name, raw)
