"""Pydantic schemas: the JSON contract between backend and frontend (see /docs for OpenAPI)."""
from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


class SourceRef(BaseModel):
    """Where in the uploaded file an item comes from (1-based lines/columns)."""
    start_line: int
    start_col: int
    end_line: int
    end_col: int
    snippet: Optional[str] = None


class TypeRef(BaseModel):
    text: str
    status: Literal["resolved", "standard_library", "unresolved"]
    target_id: Optional[str] = None
    relation: Literal["typing", "specialization"] = "typing"


class Element(BaseModel):
    id: str = Field(description="Qualified name; stable across re-uploads, used as the diagram node id.")
    name: Optional[str]
    kind: str
    parent_id: Optional[str] = None
    children: list[str] = []
    ports: list[str] = []
    depth: int = 0
    doc: Optional[str] = None
    control_type: Optional[Literal["fork", "join", "merge", "decision"]] = None
    typed_by: list[TypeRef] = []
    specializes: list[TypeRef] = []
    multiplicity: Optional[str] = None
    implicit: bool = False
    unresolved: bool = False
    source: Optional[SourceRef] = None


class Port(BaseModel):
    id: str
    owner_id: str
    name: str
    direction: Literal["in", "out", "inout"]
    item_type: Optional[TypeRef] = None
    multiplicity: Optional[str] = None
    declared_as: Optional[str] = None
    flows_in: list[str] = []
    flows_out: list[str] = []
    source: Optional[SourceRef] = None


class Flow(BaseModel):
    """A control flow (SysML succession) or an object flow (SysML flow)."""
    id: str
    kind: Literal["control", "object"]
    name: Optional[str] = None
    scope_id: str = Field(description="Element in whose body the relationship is declared.")
    source_id: Optional[str] = None
    target_id: Optional[str] = None
    source_port_id: Optional[str] = None
    target_port_id: Optional[str] = None
    item_type: Optional[TypeRef] = None
    guard: Optional[str] = None
    form: str = "explicit"
    resolved: bool = True
    problems: list[str] = []
    source: Optional[SourceRef] = None


class Relationship(BaseModel):
    """Other model relationships: perform, connect, bind, typing, specialization, import."""
    id: str
    kind: Literal["perform", "connect", "bind", "typing", "specialization", "import"]
    source_id: Optional[str] = None
    target_id: Optional[str] = None
    source_text: Optional[str] = None
    target_text: Optional[str] = None
    status: Literal["resolved", "standard_library", "unresolved"] = "resolved"
    source: Optional[SourceRef] = None


class Unresolved(BaseModel):
    id: str
    category: Literal["reference", "member", "type", "import", "missing_source"]
    name: str
    message: str
    referenced_from: Optional[str] = None
    source: Optional[SourceRef] = None


class DiagnosticOut(BaseModel):
    severity: Literal["error", "warning", "info"]
    message: str
    line: Optional[int] = None
    column: Optional[int] = None
    code: Optional[str] = None


class ParserOut(BaseModel):
    name: str
    label: str
    version: str
    authoritative: bool
    notes: str = ""


class SourceFile(BaseModel):
    filename: str
    size_bytes: int
    sha256: str
    line_count: int


class Scope(BaseModel):
    """A container whose body declares behaviour; candidate for the diagram workspace."""
    id: str
    name: Optional[str]
    kind: str
    step_count: int
    control_flow_count: int
    object_flow_count: int


class Stats(BaseModel):
    elements: int
    actions: int
    control_nodes: int
    ports: int
    input_ports: int
    output_ports: int
    control_flows: int
    object_flows: int
    other_relationships: int
    unresolved: int
    diagnostics: dict[str, int]


class Model(BaseModel):
    model_config = ConfigDict(json_schema_extra={"description": "Extracted SysML model (parser-independent)."})
    model_id: str
    status: Literal["ok", "partial"]
    created_at: str
    source_file: SourceFile
    parser: ParserOut
    roots: list[str]
    scopes: list[Scope]
    elements: list[Element]
    ports: list[Port]
    flows: list[Flow]
    relationships: list[Relationship]
    unresolved: list[Unresolved]
    diagnostics: list[DiagnosticOut]
    stats: Stats


class ModelSummary(BaseModel):
    model_id: str
    filename: str
    created_at: str
    status: str
    parser: str
    actions: int
    control_flows: int
    object_flows: int
    unresolved: int
    has_layout: bool = False


# ---- layouts (presentation only; never touches the SysML source) ---------------------------

class NodeLayout(BaseModel):
    x: float
    y: float
    width: Optional[float] = Field(default=None, ge=1, le=5000)
    height: Optional[float] = Field(default=None, ge=1, le=5000)


class Viewport(BaseModel):
    x: float = 0
    y: float = 0
    zoom: float = Field(default=1, gt=0, le=20)


class ScopeLayout(BaseModel):
    nodes: dict[str, NodeLayout] = {}
    viewport: Optional[Viewport] = None


class Preferences(BaseModel):
    model_config = ConfigDict(extra="allow")
    show_control_flows: bool = True
    show_object_flows: bool = True
    show_flow_labels: bool = True
    show_minimap: bool = True
    snap_to_grid: bool = False
    layout_direction: Literal["LR", "TB"] = "LR"


class Layout(BaseModel):
    version: int = 1
    model_id: Optional[str] = None
    filename: Optional[str] = None
    active_scope: Optional[str] = None
    scopes: dict[str, ScopeLayout] = {}
    preferences: Preferences = Preferences()
    saved_at: Optional[str] = None


class LayoutLookup(BaseModel):
    exact: Optional[Layout] = Field(default=None, description="Layout saved for this exact file content.")
    similar: Optional[Layout] = Field(
        default=None, description="Layout saved for a different version of a file with the same name.")
