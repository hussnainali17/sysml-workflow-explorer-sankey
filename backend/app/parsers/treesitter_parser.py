"""Tree-sitter based SysML v2 parser backend (open-source MIT grammar).

This is the *fallback* backend used while no SysIDE license is available. It is a real
grammar-based parser (not regex, not an LLM): it builds a concrete syntax tree and the
code below reads declarations and relationships directly from tree nodes. It does not
resolve names - that is the resolver's job - and it does not guess anything.

Known limits of the grammar (surfaced to the user as diagnostics, never hidden):
  * `first X if <guard> then Y;` (inline guard) is not accepted by tree-sitter-sysml 0.1.0.
    The block form `decide d; if <guard> then Y; else Z;` is supported.
  * Constructs without a handler below are reported as `unsupported_construct` info items.
"""
from __future__ import annotations

import re
from importlib import metadata
from typing import Optional

import tree_sitter as ts
import tree_sitter_sysml as tss

from ..ir import (
    IR, Diagnostic, IRElement, IRImport, IRPort, IRRelation, Loc, ParserInfo, Ref,
)

# --- node-type tables -------------------------------------------------------------------

DEFINITIONS = {
    "package_definition": "package",
    "library_package": "package",
    "action_definition": "action_def",
    "part_definition": "part_def",
    "item_definition": "item_def",
    "port_definition": "port_def",
    "attribute_definition": "attribute_def",
    "state_definition": "state_def",
    "requirement_definition": "requirement_def",
    "connection_definition": "connection_def",
    "flow_definition": "flow_def",
    "verification_definition": "verification_def",
    "rendering_definition": "rendering_def",
}
USAGES = {
    "action_usage": "action",
    "part_usage": "part",
    "item_usage": "item",
    "port_usage": "port_usage",
    "attribute_usage": "attribute",
    "state_usage": "state",
    "requirement_usage": "requirement",
    "connection_usage": "connection",
    "verification_usage": "verification",
    "rendering_usage": "rendering",
}
ELEMENT_NODES = {**DEFINITIONS, **USAGES}
CHAIN_TYPES = {"feature_chain", "qualified_name", "name"}
# Named nodes that are either handled explicitly or deliberately carry no model content.
IGNORED = {
    "comment", "comment_statement", "documentation", "block_comment_body", "multiplicity",
}
CONTROL_TYPE = {"fork": "fork", "join": "join", "merge": "merge", "decide": "decision"}


def _version() -> str:
    try:
        return metadata.version("tree-sitter-sysml")
    except metadata.PackageNotFoundError:  # pragma: no cover
        return "unknown"


class TreeSitterParser:
    name = "tree-sitter"

    def __init__(self) -> None:
        self._parser = ts.Parser(ts.Language(tss.language()))

    def is_available(self) -> tuple[bool, str]:
        return True, "Open-source tree-sitter SysML v2 grammar (MIT)."

    def parse(self, source: str, filename: str) -> IR:
        data = source.encode("utf-8")
        tree = self._parser.parse(data)
        ir = IR(
            parser=ParserInfo(
                name=self.name,
                label="Tree-sitter SysML v2 grammar",
                version=_version(),
                authoritative=False,
                notes=(
                    "Fallback parser: the SysIDE parser named in the proposal needs a license key. "
                    "Syntax is parsed with a real grammar, but names are resolved by this application, "
                    "not by SysIDE."
                ),
            )
        )
        _Extractor(data, ir).run(tree.root_node)
        return ir


# --- extractor ---------------------------------------------------------------------------


class _Extractor:
    def __init__(self, data: bytes, ir: IR) -> None:
        self.data = data
        self.ir = ir
        self._anon: dict[tuple[Optional[str], str], int] = {}
        self._ids: set[str] = set()

    # ---- small helpers
    def text(self, n: ts.Node) -> str:
        return self.data[n.start_byte:n.end_byte].decode("utf-8", "replace")

    def loc(self, n: ts.Node) -> Loc:
        return Loc(n.start_point[0] + 1, n.start_point[1] + 1, n.end_point[0] + 1, n.end_point[1] + 1)

    def snippet(self, n: ts.Node, limit: int = 240) -> str:
        s = re.sub(r"\s+", " ", self.text(n)).strip()
        return s if len(s) <= limit else s[: limit - 1] + "…"

    def name_text(self, n: ts.Node) -> str:
        t = self.text(n).strip()
        if len(t) >= 2 and t[0] == "'" and t[-1] == "'":
            t = t[1:-1]
        return t

    def segments(self, n: ts.Node) -> list[str]:
        if n.type == "name":
            return [self.name_text(n)]
        return [self.name_text(c) for c in n.children if c.type == "name"] or [self.name_text(n)]

    def ref(self, n: ts.Node, scope_id: str, resolved_id: Optional[str] = None) -> Ref:
        return Ref(self.segments(n), scope_id, self.loc(n), resolved_id)

    def doc_text(self, n: ts.Node) -> str:
        body = next((c for c in n.children if c.type == "block_comment_body"), None)
        raw = self.text(body) if body else self.text(n)
        raw = re.sub(r"^\s*(doc\s*)?/\*", "", raw.strip())
        raw = re.sub(r"\*/\s*$", "", raw)
        lines = [re.sub(r"^\s*\*\s?", "", ln).rstrip() for ln in raw.splitlines()]
        return "\n".join(lines).strip()

    def new_id(self, parent_id: Optional[str], name: Optional[str], kind: str) -> str:
        if name:
            base = f"{parent_id}::{name}" if parent_id else name
        else:
            key = (parent_id, kind)
            self._anon[key] = self._anon.get(key, 0) + 1
            label = f"<{kind}#{self._anon[key]}>"
            base = f"{parent_id}::{label}" if parent_id else label
        if base in self._ids:
            n = 2
            while f"{base}~{n}" in self._ids:
                n += 1
            self.ir.diagnostics.append(
                Diagnostic("warning", f"Duplicate name '{name}' in '{parent_id or '<root>'}'; the later one is "
                           f"identified as '{base}~{n}'.", code="duplicate_name")
            )
            base = f"{base}~{n}"
        self._ids.add(base)
        return base

    def chainlike(self, n: ts.Node) -> list[ts.Node]:
        return [c for c in n.children if c.type in CHAIN_TYPES]

    # ---- driver
    def run(self, root: ts.Node) -> None:
        self.collect_syntax_errors(root)
        self.walk_body(root, None)

    def collect_syntax_errors(self, root: ts.Node) -> None:
        seen: set[tuple[int, int]] = set()

        def visit(n: ts.Node) -> None:
            if n.is_missing or n.type == "ERROR":
                key = (n.start_point[0], n.start_point[1])
                if key not in seen:
                    seen.add(key)
                    what = f"missing '{n.type}'" if n.is_missing else f"unexpected text “{self.snippet(n, 60)}”"
                    self.ir.diagnostics.append(
                        Diagnostic("error", f"Syntax error: {what}", n.start_point[0] + 1, n.start_point[1] + 1,
                                   code="syntax_error")
                    )
                if n.type == "ERROR":
                    return  # children of an ERROR node add only noise
            for c in n.children:
                visit(c)

        if root.has_error:
            visit(root)

    # ---- bodies
    def walk_body(self, body: ts.Node, parent_id: Optional[str]) -> None:
        last: Optional[Ref] = None  # most recent member a `then` succession continues from
        last_decision: Optional[Ref] = None
        scope = parent_id or ""

        def need_last(node: ts.Node, what: str) -> Optional[Ref]:
            if last is None:
                self.ir.diagnostics.append(
                    Diagnostic("warning", f"'{what}' has no preceding member to continue from; "
                               "the succession source is unresolved.", node.start_point[0] + 1,
                               node.start_point[1] + 1, code="then_without_source")
                )
            return last

        for n in body.children:
            if not n.is_named or n.type in IGNORED:
                continue
            t = n.type

            if t in ELEMENT_NODES:
                el = self.make_element(n, parent_id)
                if any(c.type == "then" for c in n.children):  # `then action a {...}`
                    src = need_last(n, "then action")
                    self.ir.relations.append(IRRelation(
                        "succession", scope, src, Ref([el.name or el.id], scope, self.loc(n), el.id),
                        form="then-shorthand", loc=self.loc(n), snippet=self.snippet(n, 120),
                        problem=None if src else "missing_source"))
                if t == "action_usage":
                    last = Ref([el.name or el.id], scope, self.loc(n), el.id)

            elif t == "parameter_usage":
                self.make_port(n, parent_id)

            elif t == "control_node":
                kw = next((c.type for c in n.children if c.type in CONTROL_TYPE), None)
                nm = next((self.name_text(c) for c in n.children if c.type == "name"), None)
                el_id = self.new_id(parent_id, nm, "control")
                self.ir.elements.append(IRElement(
                    el_id, nm, "control_node", parent_id, self.loc(n),
                    control_type=CONTROL_TYPE.get(kw or "", None)))
                if not kw:
                    self.ir.diagnostics.append(Diagnostic("warning", "Control node with unrecognised keyword.",
                                                          n.start_point[0] + 1, n.start_point[1] + 1))
                me = Ref([nm or el_id], scope, self.loc(n), el_id)
                if any(c.type == "then" for c in n.children):
                    src = need_last(n, f"then {kw}")
                    self.ir.relations.append(IRRelation(
                        "succession", scope, src, me, form="then-shorthand", loc=self.loc(n),
                        snippet=self.snippet(n, 120), problem=None if src else "missing_source"))
                last = me
                if kw == "decide":
                    last_decision = me

            elif t == "first_statement":
                chains = self.chainlike(n)
                if len(chains) >= 2:
                    self.ir.relations.append(IRRelation(
                        "succession", scope, self.ref(chains[0], scope), self.ref(chains[1], scope),
                        loc=self.loc(n), snippet=self.snippet(n)))
                elif len(chains) == 1:  # `first start;` -> the next `then` continues from it
                    last = self.ref(chains[0], scope)
                else:
                    self.unsupported(n)

            elif t == "succession_statement":
                chains = self.chainlike_after_ident(n)
                nm = self.ident_name(n)
                if len(chains) >= 2:
                    self.ir.relations.append(IRRelation(
                        "succession", scope, self.ref(chains[0], scope), self.ref(chains[1], scope), name=nm,
                        loc=self.loc(n), snippet=self.snippet(n)))
                else:
                    self.unsupported(n)

            elif t == "then_succession":
                chains = self.chainlike(n)
                if chains:
                    tgt = self.ref(chains[0], scope)
                    src = need_last(n, "then")
                    self.ir.relations.append(IRRelation(
                        "succession", scope, src, tgt, form="then-shorthand", loc=self.loc(n),
                        snippet=self.snippet(n), problem=None if src else "missing_source"))
                    last = tgt
                else:
                    self.unsupported(n)

            elif t == "done_statement":
                src = need_last(n, "then done")
                self.ir.relations.append(IRRelation(
                    "succession", scope, src, Ref(["done"], scope, self.loc(n)), form="then-shorthand",
                    loc=self.loc(n), snippet=self.snippet(n), problem=None if src else "missing_source"))

            elif t in ("flow_statement", "flow_usage"):
                self.make_flow(n, scope)

            elif t == "if_then_statement":
                self.make_guarded(n, scope, last_decision or last, "if-then")
            elif t == "else_statement":
                self.make_guarded(n, scope, last_decision or last, "else")

            elif t == "connect_statement":
                ends = [c for e in n.children if e.type == "connect_endpoint" for c in self.chainlike(e)]
                if len(ends) >= 2:
                    self.ir.relations.append(IRRelation(
                        "connect", scope, self.ref(ends[0], scope), self.ref(ends[1], scope),
                        name=self.ident_name(n), loc=self.loc(n), snippet=self.snippet(n)))
                else:
                    self.unsupported(n)

            elif t == "bind_statement":
                ends = self.chainlike(n)
                if len(ends) >= 2:
                    self.ir.relations.append(IRRelation(
                        "bind", scope, self.ref(ends[0], scope), self.ref(ends[1], scope),
                        loc=self.loc(n), snippet=self.snippet(n)))
                else:
                    self.unsupported(n)

            elif t == "perform_statement":
                ends = self.chainlike(n)
                if ends and parent_id:
                    self.ir.relations.append(IRRelation(
                        "perform", scope, Ref([parent_id], scope, None, parent_id), self.ref(ends[0], scope),
                        loc=self.loc(n), snippet=self.snippet(n)))
                else:
                    self.unsupported(n)

            elif t == "import_statement":
                self.make_import(n, scope)

            else:
                self.unsupported(n)

    # ---- builders
    def unsupported(self, n: ts.Node) -> None:
        self.ir.diagnostics.append(Diagnostic(
            "info", f"Construct '{n.type}' is not extracted by the tree-sitter backend: “{self.snippet(n, 80)}”",
            n.start_point[0] + 1, n.start_point[1] + 1, code="unsupported_construct"))

    def decl_nodes(self, n: ts.Node) -> list[ts.Node]:
        out = [n]
        out += [c for c in n.children if c.type == "usage_declaration"]
        return out

    def ident_name(self, n: ts.Node) -> Optional[str]:
        for d in self.decl_nodes(n):
            ident = next((c for c in d.children if c.type == "identification"), None)
            if ident:
                nm = next((c for c in ident.children if c.type == "name"), None)
                if nm:
                    return self.name_text(nm)
        return None

    def deep_refs(self, n: ts.Node) -> list[ts.Node]:
        """All reference-like nodes below n (not descending into the references themselves)."""
        out: list[ts.Node] = []
        for x in n.children:
            if x.type in CHAIN_TYPES:
                out.append(x)
            elif x.is_named:
                out += self.deep_refs(x)
        return out

    def chainlike_after_ident(self, n: ts.Node) -> list[ts.Node]:
        return [c for c in n.children if c.type in ("feature_chain", "qualified_name")]

    def make_element(self, n: ts.Node, parent_id: Optional[str]) -> IRElement:
        kind = ELEMENT_NODES[n.type]
        nm = self.ident_name(n)
        el_id = self.new_id(parent_id, nm, kind)
        el = IRElement(el_id, nm, kind, parent_id, self.loc(n), is_definition=n.type in DEFINITIONS)
        scope = parent_id or ""
        for d in self.decl_nodes(n):
            for c in d.children:
                if c.type == "typing_part":
                    el.type_refs += [self.ref(x, el_id) for x in self.chainlike(c)]
                elif c.type in ("relationship_part", "definition_specialization"):
                    el.specializes += [self.ref(x, scope or el_id) for x in self.deep_refs(c)]
                elif c.type == "multiplicity":
                    el.multiplicity = self.text(c).strip()
        self.ir.elements.append(el)
        body = next((c for c in n.children if c.type.endswith("_body") and c.type != "block_comment_body"), None)
        if body is not None:
            doc = next((c for c in body.children if c.type == "documentation"), None)
            if doc is not None:
                el.doc = self.doc_text(doc)
            self.walk_body(body, el_id)
        return el

    def make_port(self, n: ts.Node, owner_id: Optional[str]) -> None:
        if owner_id is None:
            self.unsupported(n)
            return
        d = next((c for c in n.children if c.type == "port_direction"), None)
        direction = self.text(d).strip() if d else "in"
        nm = self.ident_name(n)
        if not nm:
            self.unsupported(n)
            return
        port = IRPort(f"{owner_id}.{nm}", owner_id, nm, direction, self.loc(n),
                      declared_as="item" if any(c.type == "item" for c in n.children) else None)
        for dn in self.decl_nodes(n):
            for c in dn.children:
                if c.type == "typing_part":
                    ch = self.chainlike(c)
                    if ch:
                        port.type_ref = self.ref(ch[0], owner_id)
                elif c.type == "multiplicity":
                    port.multiplicity = self.text(c).strip()
        self.ir.ports.append(port)

    def make_flow(self, n: ts.Node, scope: str) -> None:
        holder = next((c for c in n.children if c.type == "flow_part"), n)
        ends: dict[str, ts.Node] = {}
        mode = None
        for c in holder.children:
            if c.type in ("from", "to", "of"):
                mode = c.type
            elif c.type in CHAIN_TYPES and mode:
                ends.setdefault(mode, c)
        nm = self.ident_name(n)
        if "from" not in ends or "to" not in ends:
            self.unsupported(n)
            return
        self.ir.relations.append(IRRelation(
            "flow", scope, self.ref(ends["from"], scope), self.ref(ends["to"], scope), name=nm,
            item_type=self.ref(ends["of"], scope) if "of" in ends else None,
            loc=self.loc(n), snippet=self.snippet(n)))

    def make_guarded(self, n: ts.Node, scope: str, src: Optional[Ref], form: str) -> None:
        chains = self.chainlike(n)
        guard = None
        if form == "if-then":
            if_tok = next((c for c in n.children if c.type == "if"), None)
            then_tok = next((c for c in n.children if c.type == "then"), None)
            if if_tok is not None and then_tok is not None:
                guard = self.data[if_tok.end_byte:then_tok.start_byte].decode("utf-8", "replace").strip()
        else:
            guard = "else"
        if not chains:
            self.unsupported(n)
            return
        if src is None:
            self.ir.diagnostics.append(Diagnostic(
                "warning", f"Guarded succession ('{form}') has no preceding decision node.",
                n.start_point[0] + 1, n.start_point[1] + 1, code="then_without_source"))
        self.ir.relations.append(IRRelation(
            "succession", scope, src, self.ref(chains[-1], scope), guard=guard, form=form,
            loc=self.loc(n), snippet=self.snippet(n), problem=None if src else "missing_source"))

    def make_import(self, n: ts.Node, scope: str) -> None:
        ref = next((c for c in n.children if c.type == "import_reference"), None)
        if ref is None:
            self.unsupported(n)
            return
        wildcard = any(c.type == "wildcard_import" for c in ref.children)
        node = ref.children[0] if ref.children else ref
        segs = self.segments(node)
        self.ir.imports.append(IRImport(scope, Ref(segs, scope, self.loc(n)), wildcard, self.loc(n)))
