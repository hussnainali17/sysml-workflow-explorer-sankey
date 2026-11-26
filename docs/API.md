# API reference

Interactive OpenAPI docs: `GET /docs` (Swagger UI) and `/openapi.json`. All errors: `{"detail": {"code", "message", "diagnostics"?}}`.

| Method & path | Purpose |
|---|---|
| `GET /api/health` | `{status, parser}`; `degraded` if no parser can run |
| `GET /api/parsers` | Each backend, whether it's available, and why not |
| `POST /api/models` (multipart `file`) | Validate → parse → extract → store. Returns the full **Model** (201) |
| `GET /api/models` | Recent uploads (summaries, `has_layout`) |
| `GET /api/models/{id}` | Model JSON |
| `GET /api/models/{id}/source` | The uploaded text (read-only) |
| `DELETE /api/models/{id}` | Remove model, source and layout |
| `GET /api/models/{id}/layout` | `{exact, similar}`: layout for this exact content / for an earlier version of the same filename |
| `PUT /api/models/{id}/layout` | Save a layout (validated) |
| `DELETE /api/models/{id}/layout` | Forget saved layout |

`id` = first 32 hex chars of the file's SHA-256 (same content → same id).

### Upload errors
| Status | `code` | Cause |
|---|---|---|
| 400 | `no_file`, `invalid_extension`, `empty_file`, `binary_file`, `invalid_encoding` | bad input |
| 413 | `file_too_large` | over `SYSML_MAX_UPLOAD_BYTES` |
| 422 | `no_model_elements` | nothing extractable (includes syntax `diagnostics`) |
| 503 | `parser_unavailable` | selected parser can't run |

Files with *some* syntax errors but extractable content return 201 with `status: "partial"` and error diagnostics.

### Model JSON (abridged)
```jsonc
{
  "model_id": "…", "status": "ok|partial", "created_at": "…",
  "source_file": {"filename","size_bytes","sha256","line_count"},
  "parser": {"name","label","version","authoritative","notes"},
  "roots": ["<element id>"], "scopes": [{"id","name","kind","step_count","control_flow_count","object_flow_count"}],
  "elements": [{"id":"Pkg::Act::step","name","kind","parent_id","children":[],"ports":[],"depth","doc",
                "control_type":"fork|join|merge|decision|null","typed_by":[TypeRef],"specializes":[TypeRef],
                "implicit":false,"unresolved":false,"source":{"start_line","start_col","end_line","end_col","snippet"}}],
  "ports": [{"id":"owner.port","owner_id","name","direction":"in|out|inout","item_type":TypeRef|null,"flows_in":[],"flows_out":[]}],
  "flows": [{"id","kind":"control|object","name","scope_id","source_id","target_id","source_port_id","target_port_id",
             "item_type","guard","form":"explicit|then-shorthand|if-then|else","resolved":true,"problems":[],"source":{…}}],
  "relationships": [{"kind":"perform|connect|bind|typing|specialization|import","source_id","target_id","status":"resolved|standard_library|unresolved"}],
  "unresolved": [{"id","category":"reference|member|type|import|missing_source","name","message","referenced_from","source"}],
  "diagnostics": [{"severity","message","line","column","code"}],
  "stats": {…}
}
```
`TypeRef = {text, status: resolved|standard_library|unresolved, target_id, relation}`.
Ids are qualified names (`::`) so they stay stable across re-uploads; port ids are `<owner id>.<port name>`.
Implicit `start`/`done` have `implicit: true`; unresolved placeholders have `kind: "unresolved"`.

### Layout JSON (presentation only)
```jsonc
{ "version": 1, "active_scope": "Inspect_aircraftAutomatically",
  "scopes": { "<scope id>": { "nodes": {"<element id>": {"x","y","width?","height?"}}, "viewport": {"x","y","zoom"} } },
  "preferences": {"show_control_flows","show_object_flows","show_flow_labels","show_minimap","snap_to_grid"} }
```
The Sankey view stores its positions in the same `scopes` map under the key `"sankey:" + scopeId` (`nodes[id] = {x, y}`) and its preferences as flat primitive `sankey_*` keys inside `preferences` (accepted because `Preferences` allows extra keys). The frontend merges each view's scope/keys into the latest server layout before `PUT`, so the Diagram's and the Sankey's data never overwrite each other.

Layouts are keyed by model id (content hash) and by filename (for the "earlier version" offer). Max 5000 nodes.
