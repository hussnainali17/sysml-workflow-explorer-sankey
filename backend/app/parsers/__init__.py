"""Parser registry. SysIDE is preferred (named in the proposal); the tree-sitter backend is the
labelled fallback. The chosen backend is always reported in the model (`model.parser`)."""
from __future__ import annotations

from ..config import get_settings
from .base import ParserUnavailable, SysmlParser
from .treesitter_parser import TreeSitterParser


def available_parsers() -> list[dict]:
    out = []
    for name, factory in _FACTORIES.items():
        try:
            ok, reason = factory().is_available()
        except Exception as exc:  # pragma: no cover
            ok, reason = False, f"{type(exc).__name__}: {exc}"
        out.append({"name": name, "available": ok, "reason": reason})
    return out


def get_parser(preferred: str | None = None) -> SysmlParser:
    pref = (preferred or get_settings().parser).lower()
    if pref == "auto":
        for name in ("syside", "tree-sitter"):
            p = _FACTORIES[name]()
            if p.is_available()[0]:
                return p
        raise ParserUnavailable("No SysML parser is available.")
    if pref not in _FACTORIES:
        raise ParserUnavailable(f"Unknown parser '{pref}'. Choose one of: auto, {', '.join(_FACTORIES)}")
    p = _FACTORIES[pref]()
    ok, reason = p.is_available()
    if not ok:
        raise ParserUnavailable(f"Parser '{pref}' is not available: {reason}")
    return p


def _syside():
    from .syside_parser import SysideParser
    return SysideParser()


_FACTORIES = {"syside": _syside, "tree-sitter": TreeSitterParser}
