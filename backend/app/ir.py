"""Parser-neutral intermediate representation (IR).

Every parser backend (SysIDE, tree-sitter, ...) emits this structure. The resolver
(`resolver.py`) turns it into the final JSON model. Keeping the two apart means the
parser can be swapped without touching name resolution, validation or the API.

Nothing here is inferred: every field is either present in the source text or
absent/None.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional


@dataclass
class Loc:
    start_line: int  # 1-based
    start_col: int  # 1-based
    end_line: int
    end_col: int


@dataclass
class Ref:
    """A textual reference to another element, e.g. ``a.inner.y`` -> segments [a, inner, y]."""

    segments: list[str]
    scope_id: str  # id of the element in whose namespace the reference is written
    loc: Optional[Loc] = None
    resolved_id: Optional[str] = None  # set by backends that already resolve (e.g. SysIDE)

    @property
    def text(self) -> str:
        return ".".join(self.segments)


@dataclass
class IRElement:
    id: str
    name: Optional[str]
    kind: str  # package | action_def | action | control_node | part_def | part | ...
    parent_id: Optional[str]
    loc: Optional[Loc] = None
    doc: Optional[str] = None
    control_type: Optional[str] = None  # fork | join | merge | decision
    type_refs: list[Ref] = field(default_factory=list)  # `: T`
    specializes: list[Ref] = field(default_factory=list)  # `:> T`
    multiplicity: Optional[str] = None
    implicit: bool = False
    is_definition: bool = False


@dataclass
class IRPort:
    id: str
    owner_id: str
    name: str
    direction: str  # in | out | inout
    loc: Optional[Loc] = None
    type_ref: Optional[Ref] = None
    multiplicity: Optional[str] = None
    declared_as: Optional[str] = None  # item | None


@dataclass
class IRRelation:
    kind: str  # succession | flow | perform | connect | bind
    scope_id: str
    source: Optional[Ref]
    target: Optional[Ref]
    name: Optional[str] = None
    item_type: Optional[Ref] = None
    guard: Optional[str] = None
    form: str = "explicit"  # explicit | then-shorthand | if-then | else
    loc: Optional[Loc] = None
    snippet: Optional[str] = None
    problem: Optional[str] = None  # set by the parser when an endpoint could not be determined


@dataclass
class IRImport:
    scope_id: str
    ref: Ref
    wildcard: bool = False
    loc: Optional[Loc] = None


@dataclass
class Diagnostic:
    severity: str  # error | warning | info
    message: str
    line: Optional[int] = None
    column: Optional[int] = None
    code: Optional[str] = None


@dataclass
class ParserInfo:
    name: str  # machine id: tree-sitter | syside
    label: str
    version: str
    authoritative: bool  # True only for the parser named in the client proposal (SysIDE)
    notes: str = ""


@dataclass
class IR:
    parser: ParserInfo
    elements: list[IRElement] = field(default_factory=list)
    ports: list[IRPort] = field(default_factory=list)
    relations: list[IRRelation] = field(default_factory=list)
    imports: list[IRImport] = field(default_factory=list)
    diagnostics: list[Diagnostic] = field(default_factory=list)
