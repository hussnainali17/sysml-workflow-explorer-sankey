"""Tiny JSON file store for parsed models and saved layouts (no database needed for the MVP)."""
from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from .schemas import Layout, Model, ModelSummary

ID_RE = re.compile(r"^[0-9a-f]{32}$")


def valid_id(model_id: str) -> bool:
    return bool(ID_RE.match(model_id))


def _atomic_write(path: Path, data: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".tmp-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(data)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def _name_key(filename: str) -> str:
    return hashlib.sha256(filename.strip().lower().encode()).hexdigest()[:24]


class Store:
    def __init__(self, root: Path) -> None:
        self.root = root
        for d in ("models", "layouts", "layouts_by_name", "sources"):
            (root / d).mkdir(parents=True, exist_ok=True)

    # ---- models
    def save_model(self, model: Model, source_text: str) -> None:
        _atomic_write(self.root / "models" / f"{model.model_id}.json", model.model_dump_json())
        _atomic_write(self.root / "sources" / f"{model.model_id}.sysml", source_text)

    def load_model(self, model_id: str) -> Optional[Model]:
        p = self.root / "models" / f"{model_id}.json"
        return Model.model_validate_json(p.read_text("utf-8")) if p.exists() else None

    def load_source(self, model_id: str) -> Optional[str]:
        p = self.root / "sources" / f"{model_id}.sysml"
        return p.read_text("utf-8") if p.exists() else None

    def list_models(self) -> list[ModelSummary]:
        out: list[ModelSummary] = []
        for p in sorted((self.root / "models").glob("*.json"), key=lambda x: x.stat().st_mtime, reverse=True):
            try:
                m = Model.model_validate_json(p.read_text("utf-8"))
            except Exception:
                continue
            out.append(ModelSummary(
                model_id=m.model_id, filename=m.source_file.filename, created_at=m.created_at, status=m.status,
                parser=m.parser.label, actions=m.stats.actions, control_flows=m.stats.control_flows,
                object_flows=m.stats.object_flows, unresolved=m.stats.unresolved,
                has_layout=(self.root / "layouts" / f"{m.model_id}.json").exists()))
        return out

    def delete_model(self, model_id: str) -> bool:
        found = False
        for sub, ext in (("models", "json"), ("sources", "sysml"), ("layouts", "json")):
            p = self.root / sub / f"{model_id}.{ext}"
            if p.exists():
                p.unlink()
                found = found or sub == "models"
        return found

    # ---- layouts
    def save_layout(self, model_id: str, filename: str, layout: Layout) -> Layout:
        layout.model_id, layout.filename = model_id, filename
        layout.saved_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
        payload = layout.model_dump_json()
        _atomic_write(self.root / "layouts" / f"{model_id}.json", payload)
        _atomic_write(self.root / "layouts_by_name" / f"{_name_key(filename)}.json", payload)
        return layout

    def load_layout(self, model_id: str) -> Optional[Layout]:
        p = self.root / "layouts" / f"{model_id}.json"
        return Layout.model_validate_json(p.read_text("utf-8")) if p.exists() else None

    def load_similar_layout(self, model_id: str, filename: str) -> Optional[Layout]:
        p = self.root / "layouts_by_name" / f"{_name_key(filename)}.json"
        if not p.exists():
            return None
        lay = Layout.model_validate_json(p.read_text("utf-8"))
        return None if lay.model_id == model_id else lay

    def delete_layout(self, model_id: str) -> bool:
        p = self.root / "layouts" / f"{model_id}.json"
        existed = p.exists()
        if existed:
            p.unlink()
        for q in (self.root / "layouts_by_name").glob("*.json"):
            try:
                if json.loads(q.read_text("utf-8")).get("model_id") == model_id:
                    q.unlink()
            except Exception:
                pass
        return existed
