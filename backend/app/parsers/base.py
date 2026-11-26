from __future__ import annotations

from typing import Protocol

from ..ir import IR


class ParserUnavailable(RuntimeError):
    """Raised when a backend cannot run here (e.g. missing SysIDE license)."""


class SysmlParser(Protocol):
    name: str

    def is_available(self) -> tuple[bool, str]:
        """(available, human-readable reason)."""

    def parse(self, source: str, filename: str) -> IR:
        """Parse SysML text into the parser-neutral IR."""
