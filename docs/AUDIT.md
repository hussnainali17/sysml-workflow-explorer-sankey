# Audit of the existing implementation (`LLM-AI-Agent-based-Data-Extraction-Visualization-main.zip`)

Scope of the review: the parsing/extraction scripts, the JSON they produce, the React frontend, the SysIDE setup, and `OpsCon.sysml`.
Not read line-by-line: the slide/PowerPoint generators, feedback service and the ~60 status/guide `.md` files (out of MVP scope).

## What it is
~11.2k lines of Python in ~20 scripts plus a small React app (`App.jsx` 31 lines, `RelationshipViewer.jsx` 528, `TabularView.jsx` 311,
`AboutSection.jsx` 72). Pipeline: regex-parse the `.sysml` → JSON → **Gemini image generation** (one PNG per relationship + a
"complete diagram") → React shows the PNGs with a metadata JSON. Ollama/Gemini are also used by `llm_parser.py` / `llm_service.py`.

## Findings
| # | Finding | Evidence | Consequence |
|---|---|---|---|
| 1 | Diagrams are **generated images** shown in `<img>` | `RelationshipViewer.jsx` fetches `/relationship_images_metadata.json`, renders `<img src=…png>` | Fails the core requirement (individually editable, draggable nodes). Replaced. |
| 2 | **SysIDE is never used from code** | no `import syside` anywhere; `.syside_setup_status.txt` records the *VS Code extension* v0.8.3 + Java only | The proposal's parser is absent. See `SYSIDE_INTEGRATION.md`. |
| 3 | Parsing is **regex over text** | `re.finditer/findall` in `sysml_parser.py`, `action_parser.py`, `extract_all_flows.py` (e.g. `\bin\s+(\w+)\s*;`) | Breaks on typed ports (`in x : T;`), nested actions, quoted names, comments, `then` shorthand; no unresolved detection. Replaced by a grammar parser. |
| 4 | **Relationships are invented by name matching** | `extract_all_flows.py:~130-160` creates `io_match_*` DATA_FLOW links for every out/in pair with the same name | On `OpsCon.sysml` this rule yields **21** links vs **19** real `flow` statements: 2 do not exist in the source (`selectMission.missionCmd→flyAutomatically.missionCmd`, `executePilotCmds.missionCmd→ExecuteMission.missionCmd`). Violates "do not invent relationships". |
| 4b | Data types are **guessed from names** | `action_parser.py: infer_data_type(item_name)` ("heuristic-based") | Violates "do not invent". The new model shows only declared types. |
| 5 | LLM/image model in the data path | Gemini/Ollama scripts, `GEMINI_*.md` | Non-deterministic; explicitly disallowed as authority for structure. Removed. |
| 6 | Control flow vs object flow not modelled as such | relationships carry `connection_type`/`relationship_category` strings derived from the regexes | Replaced with explicit `kind: control|object`, port-level endpoints, source lines. |
| 7 | No layout persistence, no upload API | `main.py` is a CLI-style runner; frontend reads static files | New FastAPI upload + layout API. |
| 8 | Repo hygiene | ~60 overlapping `.md` status files, LibreOffice lock file, generated images/HTML committed | Not carried over. |

## What worked / what was reused
* **`OpsCon.sysml`**: kept as the primary test input (`backend/samples/`, `backend/tests/fixtures/`). Its content was transcribed by hand to build the acceptance test.
* **Concept reuse**: a tabular view plus a relationship browser → the new Data view (tabs for actions, hierarchy, I/O, flows, relationships, unresolved).
* The proposal's requirements drove scope. **No source code from the ZIP was carried over**: the parsing and visualisation code conflicts with
  requirements 3, 4 and 6, and the remaining pieces (PPTX export, feedback, LLM services) are explicitly out of MVP scope.

## Architectural changes
Image pipeline → `FastAPI (upload/validate) → parser backend → neutral IR → resolver → typed JSON model → React (data view + React Flow canvas)`;
layouts stored separately by content hash. Parsing, resolution, API and rendering are separate modules.
