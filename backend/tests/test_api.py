import json


def up(client, data: bytes, name="OpsCon.sysml"):
    return client.post("/api/models", files={"file": (name, data, "application/octet-stream")})


def test_health_and_parsers(client):
    h = client.get("/api/health").json()
    assert h["status"] == "ok" and h["parser"] == "tree-sitter"
    p = {b["name"]: b for b in client.get("/api/parsers").json()["backends"]}
    assert p["tree-sitter"]["available"] is True and p["syside"]["available"] is False and p["syside"]["reason"]


def test_upload_opscon_and_fetch(client, opscon_bytes):
    r = up(client, opscon_bytes)
    assert r.status_code == 201, r.text
    m = r.json()
    assert m["stats"]["control_flows"] == 10 and m["stats"]["object_flows"] == 19
    assert m["parser"]["authoritative"] is False and m["parser"]["name"] == "tree-sitter"
    mid = m["model_id"]
    assert client.get(f"/api/models/{mid}").json()["model_id"] == mid
    assert client.get(f"/api/models/{mid}/source").text == opscon_bytes.decode()
    assert client.get("/api/models").json()[0]["model_id"] == mid


def test_upload_validation(client, opscon_bytes):
    assert up(client, opscon_bytes, "model.txt").json()["detail"]["code"] == "invalid_extension"
    assert up(client, opscon_bytes, "a.zip").status_code == 400
    assert up(client, b"", "e.sysml").json()["detail"]["code"] == "empty_file"
    assert up(client, b"   \n", "e.sysml").json()["detail"]["code"] == "empty_file"
    assert up(client, b"\x00\x01\x02binary", "b.sysml").json()["detail"]["code"] == "binary_file"
    assert up(client, b"\xff\xfe\xfa", "b.sysml").json()["detail"]["code"] == "invalid_encoding"
    assert up(client, b"x" * 300_000, "big.sysml").status_code == 413
    r = up(client, b"// just a comment\n", "c.sysml")
    assert r.status_code == 422 and r.json()["detail"]["code"] == "no_model_elements"
    r = up(client, b"this is not { sysml ;;; )))", "bad.sysml")
    assert r.status_code == 422 and r.json()["detail"]["diagnostics"]


def test_path_in_filename_is_stripped(client, opscon_bytes):
    r = up(client, opscon_bytes, "../../etc/evil.sysml")
    assert r.status_code == 201 and r.json()["source_file"]["filename"] == "evil.sysml"


def test_unknown_and_invalid_ids(client):
    assert client.get("/api/models/" + "0" * 32).status_code == 404
    assert client.get("/api/models/not-an-id").status_code == 400
    assert client.get("/api/models/..%2f..%2fetc/layout").status_code in (400, 404)


def layout_body(x=10.0):
    return {"active_scope": "Inspect_aircraftAutomatically",
            "scopes": {"Inspect_aircraftAutomatically": {
                "nodes": {"Inspect_aircraftAutomatically::selectMission": {"x": x, "y": 20, "width": 300, "height": 90}},
                "viewport": {"x": -5, "y": 7, "zoom": 0.6}}},
            "preferences": {"show_object_flows": False, "layout_direction": "TB"}}


def test_layout_roundtrip_and_source_untouched(client, opscon_bytes):
    mid = up(client, opscon_bytes).json()["model_id"]
    assert client.get(f"/api/models/{mid}/layout").json() == {"exact": None, "similar": None}
    saved = client.put(f"/api/models/{mid}/layout", json=layout_body()).json()
    assert saved["saved_at"] and saved["model_id"] == mid
    got = client.get(f"/api/models/{mid}/layout").json()["exact"]
    sc = got["scopes"]["Inspect_aircraftAutomatically"]
    assert sc["nodes"]["Inspect_aircraftAutomatically::selectMission"] == {"x": 10.0, "y": 20.0, "width": 300.0, "height": 90.0}
    assert sc["viewport"] == {"x": -5.0, "y": 7.0, "zoom": 0.6}
    assert got["preferences"]["show_object_flows"] is False and got["preferences"]["layout_direction"] == "TB"
    assert client.get(f"/api/models/{mid}/source").text == opscon_bytes.decode()  # SysML untouched
    assert client.delete(f"/api/models/{mid}/layout").status_code == 204
    assert client.get(f"/api/models/{mid}/layout").json()["exact"] is None


def test_layout_validation(client, opscon_bytes):
    mid = up(client, opscon_bytes).json()["model_id"]
    bad = layout_body()
    bad["scopes"]["Inspect_aircraftAutomatically"]["viewport"]["zoom"] = 0
    assert client.put(f"/api/models/{mid}/layout", json=bad).status_code == 422
    bad = layout_body()
    bad["preferences"]["layout_direction"] = "diagonal"
    assert client.put(f"/api/models/{mid}/layout", json=bad).status_code == 422


def test_similar_layout_offered_for_edited_file(client, opscon_bytes):
    mid1 = up(client, opscon_bytes).json()["model_id"]
    client.put(f"/api/models/{mid1}/layout", json=layout_body(111))
    edited = opscon_bytes + b"\n// edited\n"
    mid2 = up(client, edited).json()["model_id"]
    assert mid2 != mid1
    look = client.get(f"/api/models/{mid2}/layout").json()
    assert look["exact"] is None and look["similar"]["model_id"] == mid1
    # re-uploading the identical file restores the exact layout
    assert up(client, opscon_bytes).json()["model_id"] == mid1
    assert client.get(f"/api/models/{mid1}/layout").json()["exact"]["scopes"]


def test_delete_model(client, opscon_bytes):
    mid = up(client, opscon_bytes).json()["model_id"]
    assert client.delete(f"/api/models/{mid}").status_code == 204
    assert client.get(f"/api/models/{mid}").status_code == 404
