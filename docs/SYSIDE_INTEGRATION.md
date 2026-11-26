# Finishing the SysIDE integration

**State:** not implemented. `backend/app/parsers/syside_parser.py` checks the license for real and reports unavailable.

## What is known (verified)
* `pip install syside` works (v0.11.0 at time of writing, Python ≥ 3.12.4). `import syside` then fails with a license refusal
  until a key is configured. The Python library is not in Sensmetry's Free plan (Business plan with trial, or Academia license;
  confirm current terms at https://sensmetry.com/plans/ and https://docs.sensmetry.com/python-lib/install/).
* The ZIP supplied with the project never calls SysIDE from code: it only documents installing the *VS Code extension*
  (`sensmetry.syside-modeler`, Java-based), which is a different product from the Python library.

## What is NOT known
The exact Python API for loading a model and walking `ActionUsage` / `ControlNode` / `FlowConnectionUsage` /
`SuccessionAsUsage` etc. could not be read: the installed package ships only a near-empty stub file and I did not find the Python API reference. Nothing was written against guessed API names.

## Steps once you have a key
1. `pip install -r backend/requirements-syside.txt`; set `SYSIDE_LICENSE_KEY` (never commit it). Confirm `python -c "import syside; print(syside.__version__)"`.
2. Implement `SysideParser.parse()` to emit the same `IR` (`app/ir.py`) as `treesitter_parser.py`. Use SysIDE's own name resolution
   to set `Ref.resolved_id`; the resolver honours it. Keep ids = qualified names so saved layouts still match.
3. Set `IMPLEMENTED = True`; run both parsers on `OpsCon.sysml` and diff the models; `tests/test_opscon_extraction.py`
   should pass unchanged. Then `SYSML_PARSER=auto` prefers SysIDE and the UI shows the green "SysIDE" badge.
4. Deployment: SysIDE contacts Sensmetry's servers on import; ensure the host can reach them and review the license terms for
   hosted/server use.
