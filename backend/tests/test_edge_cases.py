from conftest import extract


def test_unresolved_reference_is_marked_not_invented():
    m = extract("""action def A {
        action a { out x; }
        flow f1 from a.x to ghost.y;
        first a then missingStep;
    }""")
    assert {u.category for u in m.unresolved} == {"reference"}
    assert {u.name for u in m.unresolved} == {"ghost.y", "missingStep"}
    ghost = [e for e in m.elements if e.kind == "unresolved"]
    assert {e.name for e in ghost} == {"ghost.y", "missingStep"} and all(e.unresolved for e in ghost)
    f1 = next(f for f in m.flows if f.name == "f1")
    assert not f1.resolved and f1.source_port_id == "A::a.x" and f1.target_port_id is None


def test_missing_port_on_existing_action():
    m = extract("action def A { action a { out x; } action b { in y; } flow f from a.nope to b.y; }")
    assert [u.category for u in m.unresolved] == ["member"]
    f = m.flows[0]
    assert f.source_id == "A::a" and f.source_port_id is None and not f.resolved


def test_unresolved_import_and_type_and_std_lib():
    m = extract("""package P {
        import ExternalLib::*;
        import ScalarValues::*;
        action def A { in x : Missing; in y : Real; in z : ScalarValues::Integer; }
    }""")
    imports = {r.target_text: r.status for r in m.relationships if r.kind == "import"}
    assert imports == {"ExternalLib::*": "unresolved", "ScalarValues::*": "standard_library"}
    types = {p.name: p.item_type.status for p in m.ports}
    assert types == {"x": "unresolved", "y": "standard_library", "z": "standard_library"}
    assert {u.category for u in m.unresolved} == {"import", "type"}
    tmsg = next(u for u in m.unresolved if u.category == "type")
    assert "ExternalLib" in tmsg.message  # hint that the name may come from the unresolved import


def test_nested_actions_hierarchy_and_deep_flow():
    m = extract("""action def Outer {
        action a { out o; action inner { out y; } }
        action b { in i; }
        flow f1 from a.inner.y to b.i;
        flow f2 from a.o to b.i;
    }""")
    els = {e.id: e for e in m.elements}
    assert els["Outer::a::inner"].parent_id == "Outer::a" and els["Outer::a::inner"].depth == 2
    f1 = next(f for f in m.flows if f.name == "f1")
    assert f1.source_id == "Outer::a::inner" and f1.source_port_id == "Outer::a::inner.y" and f1.resolved
    assert m.unresolved == []


def test_typed_action_inherits_members_from_definition():
    m = extract("""package P {
        action def Sense { out reading; }
        action def Sys { action s : Sense; action c { in r; } flow f from s.reading to c.r; }
    }""")
    f = next(f for f in m.flows if f.name == "f")
    assert f.resolved and f.source_id == "P::Sys::s" and f.source_port_id == "P::Sense.reading"


def test_then_shorthand_and_start_idiom():
    m = extract("""action def A {
        action a; action b;
        first start;
        then a;
        then b;
        then done;
    }""")
    pairs = [(f.source_id, f.target_id, f.form) for f in m.flows if f.kind == "control"]
    assert pairs == [("A::start", "A::a", "then-shorthand"), ("A::a", "A::b", "then-shorthand"),
                     ("A::b", "A::done", "then-shorthand")]


def test_then_without_predecessor_is_unresolved_not_guessed():
    m = extract("action def A { then a; action a; }")
    f = m.flows[0]
    assert f.source_id is None and not f.resolved
    assert any(u.category == "missing_source" for u in m.unresolved)


def test_decision_with_guards():
    m = extract("""action def A {
        action b; action c;
        decide d1;
        if x > 1 then b;
        else c;
    }""")
    got = [(f.source_id, f.target_id, f.guard, f.form) for f in m.flows]
    assert got == [("A::d1", "A::b", "x > 1", "if-then"), ("A::d1", "A::c", "else", "else")]
    assert next(e for e in m.elements if e.id == "A::d1").control_type == "decision"


def test_join_node_and_object_flow_item_type():
    m = extract("""package P { item def Cmd;
      action def A { action a { out x : Cmd; } action b { in x : Cmd; } join j;
        flow of Cmd from a.x to b.x; first a then j; first j then b; } }""")
    assert next(e for e in m.elements if e.id == "P::A::j").control_type == "join"
    f = next(f for f in m.flows if f.kind == "object")
    assert f.item_type and f.item_type.status == "resolved" and f.item_type.target_id == "P::Cmd"


def test_syntax_error_reported_with_position():
    m = extract("action def A {\n  action a { out x; }\n  action b { in y; \n}\n")
    assert m.status == "partial"
    errs = [d for d in m.diagnostics if d.severity == "error"]
    assert errs and errs[0].line is not None


def test_inline_guard_form_is_flagged_not_silently_dropped():
    m = extract("action def A { action b; decide d1; first d1 if x > 1 then b; }")
    assert m.status == "partial" and any(d.code == "syntax_error" for d in m.diagnostics)


def test_other_relationships_perform_connect_bind():
    m = extract("""part def S { part e : Engine; part g : Gen; connect e.p to g.p; perform run; }
                    part def Engine { port p; } part def Gen { port p; } action def run;""")
    kinds = sorted(r.kind for r in m.relationships)
    assert "connect" in kinds and "perform" in kinds and "typing" in kinds


def test_quoted_names_with_spaces():
    m = extract("action def 'My Flow' { action 'step one' { out o; } action 'step two' { in i; } "
                "flow f from 'step one'.o to 'step two'.i; }")
    f = m.flows[0]
    assert f.source_id == "My Flow::step one" and f.resolved


def test_duplicate_names_warn_and_get_distinct_ids():
    m = extract("action def A { action a; action a; }")
    ids = [e.id for e in m.elements]
    assert len(ids) == len(set(ids)) and any(d.code == "duplicate_name" for d in m.diagnostics)


def test_stable_ids_across_reparse(opscon_bytes):
    a, b = extract(opscon_bytes.decode()), extract(opscon_bytes.decode())
    assert [e.id for e in a.elements] == [e.id for e in b.elements] and a.model_id == b.model_id
