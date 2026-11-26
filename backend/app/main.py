"""FastAPI application: upload -> validate -> parse -> JSON model; layout persistence."""
from __future__ import annotations

import logging
import os
from functools import lru_cache

from fastapi import FastAPI, File, HTTPException, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from fastapi.staticfiles import StaticFiles

from .config import get_settings
from .parsers import available_parsers, get_parser
from .parsers.base import ParserUnavailable
from .resolver import build_model
from .schemas import Layout, LayoutLookup, Model, ModelSummary
from .storage import Store, valid_id

log = logging.getLogger("sysml")
settings = get_settings()

app = FastAPI(
    title="SysML Extraction & Workflow API",
    version="1.0.0",
    description=("Upload one .sysml file, get a structured JSON model (actions, hierarchy, ports, control flows, "
                 "object flows, unresolved dependencies) and persist diagram layouts separately from the model."),
)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["*"], allow_headers=["*"])


@lru_cache
def store() -> Store:
    return Store(settings.data_dir)


def err(status: int, code: str, message: str, **extra) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message, **extra})


def _require_model(model_id: str) -> Model:
    if not valid_id(model_id):
        raise err(400, "invalid_id", "Model id must be 32 lowercase hex characters.")
    m = store().load_model(model_id)
    if m is None:
        raise err(404, "model_not_found", "No such model. Upload the file again.")
    return m


# ---- meta ----------------------------------------------------------------------------------
@app.get("/api/health", tags=["meta"])
def health() -> dict:
    try:
        p = get_parser()
        return {"status": "ok", "parser": p.name}
    except ParserUnavailable as exc:
        return {"status": "degraded", "parser": None, "reason": str(exc)}


@app.get("/api/parsers", tags=["meta"], summary="Which parser backends can run here, and why not")
def parsers() -> dict:
    return {"configured": settings.parser, "backends": available_parsers()}


# ---- models --------------------------------------------------------------------------------
@app.post("/api/models", response_model=Model, status_code=201, tags=["models"],
          summary="Upload one .sysml file and extract its model")
def upload(file: UploadFile = File(...)) -> Model:
    filename = os.path.basename((file.filename or "").replace("\\", "/")).strip()[:200]
    if not filename:
        raise err(400, "no_file", "No file was uploaded.")
    if not filename.lower().endswith(".sysml"):
        raise err(400, "invalid_extension", f"'{filename}' is not a .sysml file. Upload a single .sysml file "
                  "(ZIPs and other formats are not supported).")
    raw = file.file.read(settings.max_upload_bytes + 1)
    if len(raw) > settings.max_upload_bytes:
        raise err(413, "file_too_large", f"File exceeds the {settings.max_upload_bytes // (1024 * 1024)} MB limit.")
    if not raw.strip():
        raise err(400, "empty_file", "The file is empty.")
    if b"\x00" in raw:
        raise err(400, "binary_file", "The file looks binary, not SysML text.")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise err(400, "invalid_encoding", "The file is not valid UTF-8 text.")

    try:
        parser = get_parser()
    except ParserUnavailable as exc:
        raise err(503, "parser_unavailable", str(exc))
    try:
        ir = parser.parse(text, filename)
    except ParserUnavailable as exc:
        raise err(503, "parser_unavailable", str(exc))
    except Exception:  # pragma: no cover - defensive
        log.exception("parse failure for %s", filename)
        raise err(500, "parse_failed", "The parser crashed on this file. See server logs.")

    model = build_model(ir, filename, raw)
    real = [e for e in model.elements if not e.implicit and e.kind != "unresolved"]
    if not real:
        raise err(422, "no_model_elements",
                  "No SysML elements could be extracted from this file." + (
                      " It has syntax errors." if model.stats.diagnostics["error"] else ""),
                  diagnostics=[d.model_dump() for d in model.diagnostics][:50])
    store().save_model(model, text)
    return model


@app.get("/api/models", response_model=list[ModelSummary], tags=["models"], summary="Recently uploaded models")
def list_models() -> list[ModelSummary]:
    return store().list_models()


@app.get("/api/models/{model_id}", response_model=Model, tags=["models"])
def get_model(model_id: str) -> Model:
    return _require_model(model_id)


@app.get("/api/models/{model_id}/source", response_class=PlainTextResponse, tags=["models"],
         summary="The uploaded file's text (read-only; the original is never modified)")
def get_source(model_id: str) -> str:
    _require_model(model_id)
    return store().load_source(model_id) or ""


@app.delete("/api/models/{model_id}", status_code=204, tags=["models"])
def delete_model(model_id: str) -> Response:
    _require_model(model_id)
    store().delete_model(model_id)
    return Response(status_code=204)


# ---- layouts -------------------------------------------------------------------------------
MAX_LAYOUT_NODES = 5000


@app.get("/api/models/{model_id}/layout", response_model=LayoutLookup, tags=["layouts"],
         summary="Saved layout for this exact file, or for another version of a same-named file")
def get_layout(model_id: str) -> LayoutLookup:
    m = _require_model(model_id)
    return LayoutLookup(exact=store().load_layout(model_id),
                        similar=store().load_similar_layout(model_id, m.source_file.filename))


@app.put("/api/models/{model_id}/layout", response_model=Layout, tags=["layouts"],
         summary="Save node positions, sizes, viewport and display preferences (presentation only)")
def put_layout(model_id: str, layout: Layout) -> Layout:
    m = _require_model(model_id)
    if sum(len(s.nodes) for s in layout.scopes.values()) > MAX_LAYOUT_NODES:
        raise err(413, "layout_too_large", f"A layout may hold at most {MAX_LAYOUT_NODES} nodes.")
    return store().save_layout(model_id, m.source_file.filename, layout)


@app.delete("/api/models/{model_id}/layout", status_code=204, tags=["layouts"], summary="Reset to automatic layout")
def delete_layout(model_id: str) -> Response:
    _require_model(model_id)
    store().delete_layout(model_id)
    return Response(status_code=204)


# ---- optional: serve the built frontend ----------------------------------------------------
if settings.static_dir and os.path.isdir(settings.static_dir):
    app.mount("/", StaticFiles(directory=settings.static_dir, html=True), name="frontend")
