"""Runtime configuration, read from environment variables (see .env.example)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _csv(value: str) -> list[str]:
    return [v.strip() for v in value.split(",") if v.strip()]


@dataclass(frozen=True)
class Settings:
    data_dir: Path = field(default_factory=lambda: Path(os.getenv("SYSML_DATA_DIR", "./data")).resolve())
    max_upload_bytes: int = int(os.getenv("SYSML_MAX_UPLOAD_BYTES", str(5 * 1024 * 1024)))
    # "auto" -> SysIDE if a license is available, otherwise the tree-sitter fallback (always reported to the client)
    parser: str = os.getenv("SYSML_PARSER", "auto").lower()
    cors_origins: list[str] = field(
        default_factory=lambda: _csv(os.getenv("SYSML_CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"))
    )
    # Optional: directory with the built frontend (frontend/dist) to serve from FastAPI in production.
    static_dir: str = os.getenv("SYSML_STATIC_DIR", "")


def get_settings() -> Settings:
    return Settings()
