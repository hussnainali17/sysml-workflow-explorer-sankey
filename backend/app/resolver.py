"""IR -> final model: name resolution, control/object-flow separation, unresolved detection.

Rules (from the client's data-integrity requirement):
  * A relationship is only emitted if it is written in the source file.
  * A name that cannot be resolved is *marked* unresolved (with a visible placeholder) - nothing is
    guessed or invented, and no types are inferred from names.
"""
from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from typing import Optional

from .ir import IR, IRElement, IRRelation, Loc, Ref
from .schemas import (
    DiagnosticOut, Element, Flow, Model, ParserOut, Port, Relationship, Scope, SourceFile, SourceRef,
    Stats, TypeRef, Unresolved,
)

ACTION_KINDS = {"action_def", "action"}
STEP_KINDS = {"action", "control_node", "start", "done", "unresolved"}

# Names that live in the SysML v2 standard library and cannot be resolved from a single file.
# They are reported as "standard_library" (assumed, not verified) rather than "unresolved".
STD_PACKAGES = {
    "ScalarValues", "Base", "ISQ", "SI", "USCustomaryUnits", "Quantities", "MeasurementReferences", "Time",
    "Collections", "Occurrences", "Objects", "Items", "Parts", "Ports", "Actions", "States", "Requirements",
    "Constraints", "Connections", "Interfaces", "Allocations", "Views", "Metadata", "Performances", "Transfers",
    "ControlFunctions", "BaseFunctions", "DataFunctions", "NumericalFunctions", "BooleanFunctions",
    "StringFunctions", "CollectionFunctions", "SequenceFunctions", "TrigFunctions", "VectorFunctions",
    "Clocks", "Triggers", "Cases", "Calculations", "AnalysisCases", "VerificationCases", "UseCases",
    "KerML", "SysML", "ISQBase", "ISQSpaceTime", "ISQMechanics", "ISQThermodynamics", "ISQElectromagnetism",
    "ISQLight", "ISQAtomicNuclear", "ISQCondensedMatter", "ISQChemistryMolecular", "ISQInformation",
}
STD_TYPES = {
    "Real", "Integer", "Natural", "Positive", "Boolean", "String", "Number", "Complex", "Rational", "Nothing",
    "Anything", "Occurrence", "Item", "Part", "Action", "Port", "Attribute", "Performance", "DataValue",
    "NumericalValue", "ScalarValue",
}


def _loc(l: Optional[Loc], snippet: Optional[str] = None) -> Optional[SourceRef]:
    if l is None:
        return None
    return SourceRef(start_line=l.start_line, start_col=l.start_col, end_line=l.end_line, end_col=l.end_col,
                     snippet=snippet)


class _Res:
    """Result of resolving a (possibly dotted) reference."""

    def __init__(self, kind: str, rid: Optional[str] = None, prefix: Optional[str] = None,
                 missing: Optional[str] = None, via: Optional[str] = None):
        self.kind = kind  # element | port | none | partial
        self.id = rid
        self.via = via  # element the chain navigated through to reach a port (may differ from the port's owner)
        self.prefix = prefix  # element id reached before failing (partial)
        self.missing = missing  # the segment that could not be found


class Resolver:
    def __init__(self, ir: IR) -> None:
        self.ir = ir
        self.el: dict[str, IRElement] = {e.id: e for e in ir.elements}
        self.port: dict[str, object] = {p.id: p for p in ir.ports}
        self.children: dict[str, dict[str, str]] = {}
        self.ports_of: dict[str, dict[str, str]] = {}
        self.top: dict[str, str] = {}
        for e in ir.elements:
            if e.name:
                (self.top if e.parent_id is None else self.children.setdefault(e.parent_id, {})).setdefault(
                    e.name, e.id)
        for p in ir.ports:
            self.ports_of.setdefault(p.owner_id, {}).setdefault(p.name, p.id)
        self.type_targets_map: dict[str, list[str]] = {}  # element id -> resolved definition ids
        self.implicit: dict[str, IRElement] = {}
        self.placeholders: dict[str, IRElement] = {}
        self.unresolved: list[Unresolved] = []
        self.extra_diag: list[DiagnosticOut] = []
        self._u = 0
        self.unresolved_imports: list[str] = []

    # ---------- lookup ----------
    def _implicit(self, action_id: str, name: str) -> str:
        eid = f"{action_id}::{name}"
        if eid not in self.el and eid not in self.implicit:
            self.implicit[eid] = IRElement(eid, name, name, action_id, None, implicit=True)
        return eid

    def members(self, el_id: str, through_types: bool, _seen: Optional[set] = None) -> dict[str, tuple[str, str]]:
        seen = _seen if _seen is not None else set()
        if el_id in seen:
            return {}
        seen.add(el_id)
        out: dict[str, tuple[str, str]] = {}
        for nm, i in self.children.get(el_id, {}).items():
            out[nm] = ("element", i)
        for nm, i in self.ports_of.get(el_id, {}).items():
            out.setdefault(nm, ("port", i))
        if through_types:
            for tgt in self.type_targets_map.get(el_id, []):
                for nm, v in self.members(tgt, True, seen).items():
                    out.setdefault(nm, v)
        return out

    def first(self, scope_id: str, name: str, through_types: bool) -> Optional[tuple[str, str]]:
        s: Optional[str] = scope_id or None
        while s:
            m = self.members(s, through_types)
            if name in m:
                return m[name]
            e = self.el.get(s)
            if e and e.kind in ACTION_KINDS and name in ("start", "done"):
                return ("element", self._implicit(s, name))
            s = e.parent_id if e else None
        if name in self.top:
            return ("element", self.top[name])
        return None

    def resolve(self, ref: Ref, through_types: bool = True, start_scope: Optional[str] = None) -> _Res:
        if ref.resolved_id:
            if ref.resolved_id in self.el or ref.resolved_id in self.implicit:
                return _Res("element", ref.resolved_id)
            if ref.resolved_id in self.port:
                return _Res("port", ref.resolved_id)
        scope = ref.scope_id if start_scope is None else start_scope
        hit = self.first(scope, ref.segments[0], through_types)
        if hit is None:
            return _Res("none", missing=ref.segments[0])
        kind, rid = hit
        via: Optional[str] = None
        for seg in ref.segments[1:]:
            if kind != "element":
                return _Res("partial", prefix=None, missing=seg)
            nxt = self.members(rid, through_types).get(seg)
            if nxt is None:
                return _Res("partial", prefix=rid, missing=seg)
            via = rid
            kind, rid = nxt
        return _Res(kind, rid, via=via)

    # ---------- unresolved bookkeeping ----------
    def mark(self, category: str, name: str, message: str, frm: Optional[str], loc: Optional[Loc]) -> str:
        self._u += 1
        uid = f"U{self._u}"
        if category in ("reference", "type") and self.unresolved_imports:
            message += (" Note: this file imports packages that are not available here ("
                        + ", ".join(sorted(set(self.unresolved_imports))) + "); the name may be defined there.")
        self.unresolved.append(Unresolved(id=uid, category=category, name=name, message=message,  # type: ignore[arg-type]
                                          referenced_from=frm, source=_loc(loc)))
        return uid

    def placeholder(self, scope_id: str, text: str, loc: Optional[Loc]) -> str:
        pid = f"{scope_id}::?{text}" if scope_id else f"?{text}"
        if pid not in self.placeholders:
            self.placeholders[pid] = IRElement(pid, text, "unresolved", scope_id or None, loc)
        return pid

    # ---------- types ----------
    def resolve_type(self, ref: Ref, owner_for_report: str, relation: str, start_scope: str) -> TypeRef:
        r = self.resolve(ref, through_types=False, start_scope=start_scope)
        if r.kind == "element":
            return TypeRef(text=ref.text, status="resolved", target_id=r.id, relation=relation)  # type: ignore[arg-type]
        first = ref.segments[0]
        if first in STD_PACKAGES or (len(ref.segments) == 1 and first in STD_TYPES):
            return TypeRef(text=ref.text, status="standard_library", relation=relation)  # type: ignore[arg-type]
        self.mark("type", ref.text, f"'{ref.text}' is not defined in this file and is not a known standard-library name.",
                  owner_for_report, ref.loc)
        return TypeRef(text=ref.text, status="unresolved", relation=relation)  # type: ignore[arg-type]


def build_model(ir: IR, filename: str, content: bytes) -> Model:
    R = Resolver(ir)
    sha = hashlib.sha256(content).hexdigest()
    rels: list[Relationship] = []
    rel_n = {"n": 0}

    def rel_id(prefix: str) -> str:
        rel_n["n"] += 1
        return f"{prefix}{rel_n['n']}"

    # --- 0. imports first (they colour the "unresolved" messages)
    for imp in ir.imports:
        first = imp.ref.segments[0]
        hit = R.resolve(imp.ref, through_types=False)
        if hit.kind == "element":
            status, tgt = "resolved", hit.id
        elif first in STD_PACKAGES:
            status, tgt = "standard_library", None
        else:
            status, tgt = "unresolved", None
            R.unresolved_imports.append(imp.ref.text)
            R.mark("import", imp.ref.text, f"Imported package '{imp.ref.text}' is not defined in this file "
                   "and cannot be loaded from a single-file upload.", imp.scope_id or None, imp.loc)
        rels.append(Relationship(id=rel_id("imp"), kind="import", source_id=imp.scope_id or None, target_id=tgt,
                                 target_text=imp.ref.text + ("::*" if imp.wildcard else ""), status=status,  # type: ignore[arg-type]
                                 source=_loc(imp.loc)))

    # --- 1. types / specializations (definitions only through the lexical scope of the owner)
    typed: dict[str, list[TypeRef]] = {}
    spec: dict[str, list[TypeRef]] = {}
    for e in ir.elements:
        start = e.parent_id or ""
        for r in e.type_refs:
            t = R.resolve_type(r, e.id, "typing", start)
            typed.setdefault(e.id, []).append(t)
            if t.target_id:
                R.type_targets_map.setdefault(e.id, []).append(t.target_id)
            rels.append(Relationship(id=rel_id("typ"), kind="typing", source_id=e.id, target_id=t.target_id,
                                     target_text=t.text, status=t.status, source=_loc(r.loc)))
        for r in e.specializes:
            t = R.resolve_type(r, e.id, "specialization", start)
            spec.setdefault(e.id, []).append(t)
            if t.target_id:
                R.type_targets_map.setdefault(e.id, []).append(t.target_id)
            rels.append(Relationship(id=rel_id("spc"), kind="specialization", source_id=e.id,
                                     target_id=t.target_id, target_text=t.text, status=t.status,
                                     source=_loc(r.loc)))

    port_types: dict[str, TypeRef] = {}
    for p in ir.ports:
        if p.type_ref:
            port_types[p.id] = R.resolve_type(p.type_ref, p.id, "typing", p.owner_id)

    # --- 2. relations -> flows
    flows: list[Flow] = []
    ctl_n: dict[str, int] = {}
    obj_n: dict[str, int] = {}

    def endpoint(ref: Optional[Ref], scope: str, owner: str, problem: Optional[str], want_feature: bool):
        """-> (node_id, port_id, problems[])"""
        if ref is None:
            msg = problem or "missing endpoint"
            R.mark("missing_source", msg, "A `then`/guard continues from a previous member, but none exists.",
                   owner, None)
            return None, None, [msg]
        res = R.resolve(ref)
        if res.kind == "element":
            return res.id, None, []
        if res.kind == "port":
            if not want_feature:
                R.mark("reference", ref.text, f"'{ref.text}' is a port, but a control-flow endpoint must be a step "
                       "(action or control node).", owner, ref.loc)
                return R.placeholder(scope, ref.text, ref.loc), None, [f"'{ref.text}' is a port, not a step"]
            port = R.port[res.id]  # type: ignore[index]
            return res.via or port.owner_id, res.id, []  # type: ignore[attr-defined]
        if res.kind == "none":
            R.mark("reference", ref.text, f"'{res.missing}' is not defined in '{scope or '<root>'}' or any "
                   "enclosing scope.", owner, ref.loc)
            return R.placeholder(scope, ref.text, ref.loc), None, [f"'{ref.text}' is unresolved"]
        # partial: prefix element exists but a member is missing
        if res.prefix:
            R.mark("member", ref.text, f"'{res.prefix}' has no member named '{res.missing}'.", owner, ref.loc)
            return res.prefix, None, [f"'{ref.text}': no member '{res.missing}' on '{res.prefix}'"]
        R.mark("reference", ref.text, f"Cannot navigate into '{res.missing}'.", owner, ref.loc)
        return R.placeholder(scope, ref.text, ref.loc), None, [f"'{ref.text}' is unresolved"]

    for r in ir.relations:
        scope = r.scope_id
        owner = scope or None
        if r.kind == "succession":
            s_id, _, s_pr = endpoint(r.source, scope, scope, r.problem, False)
            t_id, _, t_pr = endpoint(r.target, scope, scope, None, False)
            ctl_n[scope] = ctl_n.get(scope, 0) + 1
            fid = f"{scope}::succession#{ctl_n[scope]}" if scope else f"succession#{ctl_n[scope]}"
            probs = s_pr + t_pr
            flows.append(Flow(id=fid, kind="control", name=r.name, scope_id=scope, source_id=s_id, target_id=t_id,
                              guard=r.guard, form=r.form, resolved=not probs, problems=probs,
                              source=_loc(r.loc, r.snippet)))
        elif r.kind == "flow":
            s_node, s_port, s_pr = endpoint(r.source, scope, scope, None, True)
            t_node, t_port, t_pr = endpoint(r.target, scope, scope, None, True)
            probs = s_pr + t_pr
            # direction sanity (information only, never changes the data)
            if s_port and s_node != scope and getattr(R.port[s_port], "direction", "") == "in":
                R.extra_diag.append(DiagnosticOut(severity="warning", code="flow_direction", line=r.loc.start_line if r.loc else None,
                                                  column=r.loc.start_col if r.loc else None,
                                                  message=f"Flow source '{s_port}' is declared as an input port."))
            if t_port and t_node != scope and getattr(R.port[t_port], "direction", "") == "out":
                R.extra_diag.append(DiagnosticOut(severity="warning", code="flow_direction", line=r.loc.start_line if r.loc else None,
                                                  column=r.loc.start_col if r.loc else None,
                                                  message=f"Flow target '{t_port}' is declared as an output port."))
            obj_n[scope] = obj_n.get(scope, 0) + 1
            if r.name:
                fid = f"{scope}::{r.name}" if scope else r.name
            else:
                fid = f"{scope}::flow#{obj_n[scope]}" if scope else f"flow#{obj_n[scope]}"
            itype = R.resolve_type(r.item_type, fid, "typing", scope) if r.item_type else None
            flows.append(Flow(id=fid, kind="object", name=r.name, scope_id=scope, source_id=s_node, target_id=t_node,
                              source_port_id=s_port, target_port_id=t_port, item_type=itype, resolved=not probs,
                              problems=probs, source=_loc(r.loc, r.snippet)))
        else:  # perform | connect | bind
            s_res = R.resolve(r.source) if r.source else None
            t_res = R.resolve(r.target) if r.target else None
            status = "resolved"
            tgt = t_res.id if t_res and t_res.kind in ("element", "port") else None
            src = s_res.id if s_res and s_res.kind in ("element", "port") else None
            if r.target and tgt is None:
                status = "unresolved"
                R.mark("reference", r.target.text, f"'{r.target.text}' (target of {r.kind}) could not be resolved.",
                       owner, r.target.loc)
            if r.source and src is None:
                status = "unresolved"
                R.mark("reference", r.source.text, f"'{r.source.text}' (source of {r.kind}) could not be resolved.",
                       owner, r.source.loc)
            rels.append(Relationship(id=rel_id(r.kind[:3]), kind=r.kind, source_id=src, target_id=tgt,  # type: ignore[arg-type]
                                     source_text=r.source.text if r.source else None,
                                     target_text=r.target.text if r.target else None, status=status,  # type: ignore[arg-type]
                                     source=_loc(r.loc, r.snippet)))

    # --- 3. assemble elements (original + implicit + placeholders)
    all_el: list[IRElement] = list(ir.elements) + list(R.implicit.values()) + list(R.placeholders.values())
    by_id = {e.id: e for e in all_el}
    kids: dict[str, list[str]] = {}
    for e in all_el:
        if e.parent_id:
            kids.setdefault(e.parent_id, []).append(e.id)
    pts: dict[str, list[str]] = {}
    for p in ir.ports:
        pts.setdefault(p.owner_id, []).append(p.id)

    def depth(e: IRElement) -> int:
        d, cur, guard = 0, e, 0
        while cur.parent_id and cur.parent_id in by_id and guard < 200:
            d, cur, guard = d + 1, by_id[cur.parent_id], guard + 1
        return d

    elements: list[Element] = []
    for e in all_el:
        elements.append(Element(
            id=e.id, name=e.name, kind=e.kind, parent_id=e.parent_id, children=kids.get(e.id, []),
            ports=pts.get(e.id, []), depth=depth(e), doc=e.doc or (
                "Implicit feature of the standard-library Actions::Action (not written in the source file)."
                if e.implicit else None),
            control_type=e.control_type,  # type: ignore[arg-type]
            typed_by=typed.get(e.id, []), specializes=spec.get(e.id, []), multiplicity=e.multiplicity,
            implicit=e.implicit, unresolved=e.kind == "unresolved", source=_loc(e.loc)))

    ports: list[Port] = []
    fin: dict[str, list[str]] = {}
    fout: dict[str, list[str]] = {}
    for f in flows:
        if f.kind == "object":
            if f.source_port_id:
                fout.setdefault(f.source_port_id, []).append(f.id)
            if f.target_port_id:
                fin.setdefault(f.target_port_id, []).append(f.id)
    for p in ir.ports:
        ports.append(Port(id=p.id, owner_id=p.owner_id, name=p.name, direction=p.direction,  # type: ignore[arg-type]
                          item_type=port_types.get(p.id), multiplicity=p.multiplicity, declared_as=p.declared_as,
                          flows_in=fin.get(p.id, []), flows_out=fout.get(p.id, []), source=_loc(p.loc)))

    # --- 4. scopes (containers that declare behaviour)
    scope_stats: dict[str, dict[str, int]] = {}
    for f in flows:
        s = scope_stats.setdefault(f.scope_id, {"c": 0, "o": 0})
        s["c" if f.kind == "control" else "o"] += 1
    scopes: list[Scope] = []
    for sid, st in scope_stats.items():
        if not sid or sid not in by_id:
            continue
        steps = [c for c in kids.get(sid, []) if by_id[c].kind in STEP_KINDS]
        scopes.append(Scope(id=sid, name=by_id[sid].name, kind=by_id[sid].kind, step_count=len(steps),
                            control_flow_count=st["c"], object_flow_count=st["o"]))
    scopes.sort(key=lambda s: -(s.control_flow_count + s.object_flow_count))

    # --- 5. diagnostics, stats
    diags = [DiagnosticOut(severity=d.severity, message=d.message, line=d.line, column=d.column, code=d.code)  # type: ignore[arg-type]
             for d in ir.diagnostics] + R.extra_diag
    dcount = {"error": 0, "warning": 0, "info": 0}
    for d in diags:
        dcount[d.severity] += 1
    stats = Stats(
        elements=len(elements),
        actions=sum(1 for e in elements if e.kind in ("action", "action_def")),
        control_nodes=sum(1 for e in elements if e.kind in ("control_node", "start", "done")),
        ports=len(ports), input_ports=sum(1 for p in ports if p.direction in ("in", "inout")),
        output_ports=sum(1 for p in ports if p.direction in ("out", "inout")),
        control_flows=sum(1 for f in flows if f.kind == "control"),
        object_flows=sum(1 for f in flows if f.kind == "object"),
        other_relationships=len(rels), unresolved=len(R.unresolved), diagnostics=dcount)

    text = content.decode("utf-8", "replace")
    return Model(
        model_id=sha[:32],
        status="partial" if dcount["error"] else "ok",
        created_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        source_file=SourceFile(filename=filename, size_bytes=len(content), sha256=sha,
                               line_count=text.count("\n") + (0 if text.endswith("\n") or not text else 1)),
        parser=ParserOut(name=ir.parser.name, label=ir.parser.label, version=ir.parser.version,
                         authoritative=ir.parser.authoritative, notes=ir.parser.notes),
        roots=[e.id for e in all_el if e.parent_id is None and e.kind != "unresolved"],
        scopes=scopes, elements=elements, ports=ports, flows=flows, relationships=rels,
        unresolved=R.unresolved, diagnostics=diags, stats=stats)
