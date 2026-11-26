"""SysIDE backend (preferred parser per the client proposal) - SEAM ONLY, NOT YET IMPLEMENTED.

Status, stated plainly:
  * `pip install syside` works, but `import syside` requires a Sensmetry license key
    (SYSIDE_LICENSE_KEY). The Python library is part of Sensmetry's Business plan (30-day trial on
    request) or an Academia license; it is not in the Free plan. No key was available while this
    MVP was built, so the model-traversal code could not be written against, or validated on, the
    real API. Writing it blind would risk silently producing wrong data.
  * This class therefore reports itself as unavailable, with the reason, and `SYSML_PARSER=auto`
    falls back to the tree-sitter backend (always labelled in the UI/API).

To finish the integration once a key exists (see docs/SYSIDE_INTEGRATION.md):
  1. export SYSIDE_LICENSE_KEY=...   2. implement `parse()` below: load the file with SysIDE,
  walk ActionUsage / ControlNode / FlowConnectionUsage / SuccessionAsUsage / parameters and emit the
  same `IR` that treesitter_parser.py emits (set Ref.resolved_id from SysIDE's own resolution);
  3. set IMPLEMENTED = True and run `pytest -m syside` (tests/test_syside_contract.py).
"""
from __future__ import annotations

import os

from ..ir import IR
from .base import ParserUnavailable

IMPLEMENTED = False


class SysideParser:
    name = "syside"

    def is_available(self) -> tuple[bool, str]:
        try:
            import syside  # noqa: F401  (license is checked on first attribute access)
            syside.__version__  # type: ignore[attr-defined]
        except ImportError as exc:
            first = str(exc).strip().splitlines()[0] if str(exc).strip() else "import failed"
            has_key = bool(os.getenv("SYSIDE_LICENSE_KEY") or os.getenv("SYSIDE_LICENSE_KEY_FILE"))
            return False, (f"SysIDE could not be loaded ({first}). "
                           + ("A license variable is set but was refused." if has_key
                              else "No SYSIDE_LICENSE_KEY is set."))
        except AttributeError as exc:  # pragma: no cover
            return False, f"SysIDE import is incomplete: {exc}"
        if not IMPLEMENTED:
            return False, ("SysIDE is installed and licensed, but the model-traversal adapter has not yet been "
                           "implemented/validated (see docs/SYSIDE_INTEGRATION.md).")
        return True, "SysIDE is available."

    def parse(self, source: str, filename: str) -> IR:  # pragma: no cover
        raise ParserUnavailable("SysIDE adapter is not implemented yet.")
