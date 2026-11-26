"""Verify extraction against facts read BY HAND from OpsCon.sysml (not produced by the parser)."""
import re

from conftest import extract

ROOT = "Inspect_aircraftAutomatically"

ACTIONS = {  # action -> (inputs, outputs), transcribed from the source
    "selectMission": ([], ["missionCmd"]),
    "ExecuteMission": (["missionCmd"], ["onCmd"]),
    "environmentalConditions": ([], ["air", "darg_lift", "light"]),
    "aircraft_inParking": ([], ["aircraftView"]),
    "flyAutomatically": (["onCmd", "missionCmd", "obstaclePosition", "depthEstimation", "air", "darg_lift"],
                         ["flightData", "thrust"]),
    "operateVAV": ([], ["pilotCmd", "cameraCmd"]),
    "executePilotCmds": (["pilotCmd"], ["missionCmd"]),
    "displaceAir": (["thrust"], []),
    "Obstacles": ([], ["obstaclePosition"]),
    "controlCameraOrientation": (["cameraCmd"], ["cameraCtrCmd"]),
    "inspectAircraftExternalSurface": (["cameraCtrCmd", "aircraftView", "light"], ["depthEstimation", "aircraftVisualData"]),
    "monitorMissionProgress": (["flightData", "aircraftVisualData"], ["missionStatus", "inspectionData"]),
    "displayMissionStatus": (["missionStatus"], ["missionStatusView"]),
    "provideInspectionResults": (["inspectionData"], ["inspectionResults"]),
    "UAVposition_Monitoring": (["missionStatusView"], []),
    "storeInspectionResults": (["inspectionResults"], []),
}
OBJECT_FLOWS = {  # name: (src action.port, dst action.port)
    "flow1": ("selectMission.missionCmd", "ExecuteMission.missionCmd"),
    "flowcmd": ("ExecuteMission.onCmd", "flyAutomatically.onCmd"),
    "flow2": ("environmentalConditions.air", "flyAutomatically.air"),
    "flow3": ("operateVAV.pilotCmd", "executePilotCmds.pilotCmd"),
    "flow4": ("executePilotCmds.missionCmd", "flyAutomatically.missionCmd"),
    "flow5": ("environmentalConditions.darg_lift", "flyAutomatically.darg_lift"),
    "flow6": ("flyAutomatically.thrust", "displaceAir.thrust"),
    "flow7": ("Obstacles.obstaclePosition", "flyAutomatically.obstaclePosition"),
    "flow8": ("operateVAV.cameraCmd", "controlCameraOrientation.cameraCmd"),
    "flow9": ("controlCameraOrientation.cameraCtrCmd", "inspectAircraftExternalSurface.cameraCtrCmd"),
    "flow10": ("aircraft_inParking.aircraftView", "inspectAircraftExternalSurface.aircraftView"),
    "flow11": ("environmentalConditions.light", "inspectAircraftExternalSurface.light"),
    "flow12": ("inspectAircraftExternalSurface.depthEstimation", "flyAutomatically.depthEstimation"),
    "flow13": ("flyAutomatically.flightData", "monitorMissionProgress.flightData"),
    "flow14": ("inspectAircraftExternalSurface.aircraftVisualData", "monitorMissionProgress.aircraftVisualData"),
    "flow15": ("monitorMissionProgress.missionStatus", "displayMissionStatus.missionStatus"),
    "flow16": ("monitorMissionProgress.inspectionData", "provideInspectionResults.inspectionData"),
    "flow17": ("displayMissionStatus.missionStatusView", "UAVposition_Monitoring.missionStatusView"),
    "flow18": ("provideInspectionResults.inspectionResults", "storeInspectionResults.inspectionResults"),
}
CONTROL_FLOWS = {  # (source, target) - 10 `first ... then ...` lines
    ("start", "fork2"), ("fork2", "selectMission"), ("fork2", "environmentalConditions"),
    ("fork2", "aircraft_inParking"), ("selectMission", "fork3"), ("fork3", "merge1"), ("merge1", "operateVAV"),
    ("fork3", "Obstacles"), ("UAVposition_Monitoring", "merge1"), ("storeInspectionResults", "done"),
}


def local(model_id: str) -> str:
    return model_id.removeprefix(ROOT + "::")


def test_counts_match_source_text(opscon_bytes):
    """Independent line-based sanity check (no parser involved)."""
    text = opscon_bytes.decode()
    m = extract(text)
    assert m.stats.object_flows == len(re.findall(r"^\s*flow\s", text, re.M)) == 19
    assert m.stats.control_flows == len(re.findall(r"^\s*first\s", text, re.M)) == 10
    assert m.status == "ok" and m.stats.diagnostics == {"error": 0, "warning": 0, "info": 0}


def test_actions_and_ports(opscon_bytes):
    m = extract(opscon_bytes.decode())
    els = {e.id: e for e in m.elements}
    ports = {p.id: p for p in m.ports}
    for name, (ins, outs) in ACTIONS.items():
        e = els[f"{ROOT}::{name}"]
        assert e.kind == "action" and e.parent_id == ROOT
        got_in = [ports[p].name for p in e.ports if ports[p].direction == "in"]
        got_out = [ports[p].name for p in e.ports if ports[p].direction == "out"]
        assert got_in == ins and got_out == outs, name
    assert len([e for e in m.elements if e.kind == "action"]) == 16
    assert els[ROOT].kind == "action_def" and len(els[ROOT].children) == 16 + 3 + 2  # actions + fork2/fork3/merge1 + start/done


def test_control_nodes(opscon_bytes):
    m = extract(opscon_bytes.decode())
    cn = {local(e.id): e for e in m.elements if e.kind == "control_node"}
    assert {k: v.control_type for k, v in cn.items()} == {"fork2": "fork", "fork3": "fork", "merge1": "merge"}
    impl = {local(e.id): e for e in m.elements if e.implicit}
    assert set(impl) == {"start", "done"} and all(e.parent_id == ROOT for e in impl.values())


def test_object_flows_exact(opscon_bytes):
    m = extract(opscon_bytes.decode())
    got = {}
    for f in m.flows:
        if f.kind != "object":
            continue
        assert f.resolved and f.source_port_id and f.target_port_id
        got[f.name] = (local(f.source_port_id), local(f.target_port_id))
    assert got == OBJECT_FLOWS


def test_control_flows_exact(opscon_bytes):
    m = extract(opscon_bytes.decode())
    got = {(local(f.source_id), local(f.target_id)) for f in m.flows if f.kind == "control"}
    assert got == CONTROL_FLOWS and len([f for f in m.flows if f.kind == "control"]) == 10


def test_no_invented_relationships(opscon_bytes):
    """The old pipeline added name-matched 'io_match' links. Here every flow must carry a source line."""
    m = extract(opscon_bytes.decode())
    lines = opscon_bytes.decode().splitlines()
    for f in m.flows:
        assert f.source is not None
        stmt = lines[f.source.start_line - 1]
        assert stmt.lstrip().startswith(("flow", "first")), (f.id, stmt)
    # e.g. flyAutomatically.missionCmd has exactly ONE incoming flow (from executePilotCmds), even though
    # selectMission also outputs a port named missionCmd.
    fly_mc = next(p for p in m.ports if p.id.endswith("flyAutomatically.missionCmd"))
    assert fly_mc.flows_in == [f"{ROOT}::flow4"]


def test_untyped_ports_are_not_guessed(opscon_bytes):
    m = extract(opscon_bytes.decode())
    assert all(p.item_type is None for p in m.ports)


def test_no_unresolved_in_opscon(opscon_bytes):
    m = extract(opscon_bytes.decode())
    assert m.unresolved == []
