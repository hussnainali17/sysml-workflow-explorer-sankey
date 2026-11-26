import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ReactFlow, ReactFlowProvider, Background, BackgroundVariant, Controls, MiniMap, Panel,
  useNodesState, useEdgesState, useReactFlow,
} from '@xyflow/react'
import { autoLayout, buildScopeGraph, defaultScope, listScopes, CONTROL_COLOR } from '../lib/graph.js'
import { applyScopeLayout, diagramPrefs, extractScopeLayout, positionsEqual } from '../lib/layout.js'
import { indexModel, scopeForElement } from '../lib/model.js'
import { nodeTypes } from '../components/nodes.jsx'
import { ElementDetails, FlowDetails } from '../components/Inspector.jsx'
import { Badge } from '../components/ui.jsx'
import { useApp } from '../ctx.js'

const prefsEqual = (a, b) => Object.keys({ ...a, ...b }).every((k) => a[k] === b[k])
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '')

function Toggle({ checked, onChange, children, testid }) {
  return (
    <label className="inline-flex cursor-pointer select-none items-center gap-1.5 rounded-md border border-line bg-white px-2 py-1 text-xs hover:bg-canvas">
      <input type="checkbox" data-testid={testid} checked={checked} onChange={(e) => onChange(e.target.checked)} className="accent-[#0b5cad]" />
      {children}
    </label>
  )
}

function Legend() {
  return (
    <div className="card pointer-events-none px-3 py-2 text-[11.5px] text-ink-soft shadow-sm" aria-label="Legend">
      <div className="flex items-center gap-2">
        <svg width="40" height="10"><line x1="1" y1="5" x2="32" y2="5" stroke={CONTROL_COLOR} strokeWidth="1.8" strokeDasharray="6 4" /><path d="M30 1 L39 5 L30 9z" fill={CONTROL_COLOR} /></svg>
        Control flow <span className="text-ink-mute">(execution order)</span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        <svg width="40" height="10"><line x1="1" y1="5" x2="32" y2="5" stroke="#2a9d8f" strokeWidth="5" opacity=".62" /><path d="M30 1 L39 5 L30 9z" fill="#2a9d8f" opacity=".8" /></svg>
        Object flow <span className="text-ink-mute">(data, port to port)</span>
      </div>
      <div className="mt-1 flex items-center gap-3 text-ink-mute">
        <span>● start</span><span>◎ done</span><span>▮ fork/join</span><span>◇ merge/decision</span>
      </div>
    </div>
  )
}

function Canvas({ onDirtyChange, model, scopes, scopeId, scopeLayout, baselineIsSaved, savedAt, prefs, setPrefs, prefsDirty, saving, onSave, onSwitchScope, focus, onFocusHandled, notice }) {
  const rf = useReactFlow()
  const idx = useMemo(() => indexModel(model), [model])
  const graph = useMemo(() => buildScopeGraph(model, scopeId), [model, scopeId])
  const initial = useMemo(() => {
    const auto = autoLayout(graph.nodes, graph.edges)
    const applied = applyScopeLayout(auto, scopeLayout)
    return { auto, ...applied }
  }, [graph, scopeLayout])

  const [nodes, setNodes, onNodesChange] = useNodesState(initial.nodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(graph.edges)
  const [baseline, setBaseline] = useState(() => extractScopeLayout(baselineIsSaved ? initial.nodes : initial.auto))
  const [find, setFind] = useState('')
  const handled = useRef(null)

  const current = useMemo(() => extractScopeLayout(nodes), [nodes])
  const posDirty = !positionsEqual(current, baseline)
  const dirty = posDirty || prefsDirty
  useEffect(() => { onDirtyChange?.(dirty); return () => onDirtyChange?.(false) }, [dirty]) // eslint-disable-line react-hooks/exhaustive-deps

  const selNodes = nodes.filter((n) => n.selected).map((n) => n.id)
  const selEdges = edges.filter((e) => e.selected).map((e) => e.id)

  const displayEdges = useMemo(() => edges
    .filter((e) => (e.data.kind === 'control' ? prefs.show_control_flows : prefs.show_object_flows))
    .map((e) => ({
      ...e,
      label: prefs.show_flow_labels ? e.label : undefined,
      className: selNodes.length && !selNodes.includes(e.source) && !selNodes.includes(e.target) && !e.selected ? 'dim' : '',
      labelStyle: { fontSize: 10.5, fill: '#2b3745', fontWeight: 500 },
      labelBgStyle: { fill: '#ffffff', fillOpacity: 0.85 },
      labelBgPadding: [4, 2], labelBgBorderRadius: 3,
      interactionWidth: 18,
    })), [edges, prefs, selNodes.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps

  const nodeIdFor = useCallback((elementId) => {
    let cur = elementId
    const ids = new Set(nodes.map((n) => n.id))
    const byEl = new Map(nodes.map((n) => [n.data.elementId, n.id]))
    while (cur) {
      if (byEl.has(cur)) return byEl.get(cur)
      if (ids.has(cur)) return cur
      cur = idx.el.get(cur)?.parent_id || idx.port.get(cur)?.owner_id
    }
    return null
  }, [nodes, idx])

  const focusNodes = useCallback((nodeIds, selectNode, selectEdge) => {
    setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === selectNode })))
    setEdges((es) => es.map((e) => ({ ...e, selected: e.id === selectEdge })))
    setTimeout(() => rf.fitView({ nodes: nodeIds.map((id) => ({ id })), padding: 0.5, maxZoom: 1.25, duration: 450 }), 30)
  }, [rf, setNodes, setEdges])

  const locate = useCallback((t) => {
    if (t.type === 'flow') {
      const e = edges.find((x) => x.id === t.id)
      if (e) { focusNodes([e.source, e.target], null, e.id); return true }
      return false
    }
    const id = nodeIdFor(t.id)
    if (id) { focusNodes([id], id, null); return true }
    return false
  }, [edges, nodeIdFor, focusNodes])

  // Honour "show in diagram" requests coming from the data view / inspector.
  useEffect(() => {
    if (!focus || handled.current === focus.nonce) return
    if (focus.scopeId && focus.scopeId !== scopeId) return
    handled.current = focus.nonce
    if (!focus.target) { onFocusHandled(focus.nonce, true); return } // scope-only request (drill-in)
    const ok = locate(focus.target)
    onFocusHandled(focus.nonce, ok)
  }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps

  const runAutoLayout = () => {
    const fresh = autoLayout(graph.nodes, graph.edges).map((n) => ({ ...n, selected: false }))
    setNodes(fresh)
    setTimeout(() => rf.fitView({ padding: 0.15, duration: 350 }), 30)
  }
  const revert = () => {
    setNodes(initial.nodes)
    setBaseline(extractScopeLayout(baselineIsSaved ? initial.nodes : initial.auto))
  }
  const doSave = async () => {
    const ok = await onSave({ nodes: current, viewport: rf.getViewport() })
    if (ok) setBaseline(current)
  }

  const findMatches = useMemo(() => nodes.map((n) => n.data.label), [nodes])
  const doFind = (v) => {
    setFind(v)
    const n = nodes.find((x) => x.data.label === v)
    if (n) focusNodes([n.id], n.id, null)
  }

  const selectFromInspector = (t) => {
    if (!locate(t)) {
      // outside this diagram (e.g. parent or element in another scope): open the right scope
      const target = t.type === 'flow' ? idx.flow.get(t.id)?.scope_id : scopeForElement(model, scopes, t.id)
      if (target && target !== scopeId) onSwitchScope(target, t)
    }
  }

  const inspectNode = selNodes.length === 1 ? nodes.find((n) => n.id === selNodes[0]) : null
  const inspectEdge = !inspectNode && selEdges.length === 1 ? edges.find((e) => e.id === selEdges[0]) : null

  const status = dirty ? { tone: 'amber', text: 'Unsaved changes' }
    : savedAt ? { tone: 'green', text: `Layout saved · ${fmtTime(savedAt)}` }
      : { tone: 'gray', text: 'Automatic layout (nothing saved yet)' }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-white px-3 py-2" data-testid="diagram-toolbar">
        <select aria-label="Diagram scope" data-testid="scope-select" value={scopeId} onChange={(e) => onSwitchScope(e.target.value)}
          className="h-8 min-w-[200px] max-w-[420px] rounded-md border border-line bg-white px-2 text-[13px]" disabled={scopes.length < 2}>
          {scopes.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.steps} steps, {s.control + s.object} flows)</option>)}
        </select>
        <input list="find-nodes" value={find} onChange={(e) => doFind(e.target.value)} placeholder="Find node…" aria-label="Find node"
          className="h-8 w-44 rounded-md border border-line bg-white px-2.5 text-[13px] placeholder:text-ink-mute" />
        <datalist id="find-nodes">{findMatches.map((l) => <option key={l} value={l} />)}</datalist>
        <div className="mx-1 h-5 w-px bg-line" />
        <button type="button" className="btn btn-primary btn-sm" data-testid="save-layout" onClick={doSave} disabled={saving}>{saving ? 'Saving…' : 'Save layout'}</button>
        <button type="button" className="btn btn-sm" data-testid="auto-layout" onClick={runAutoLayout} title="Re-arrange all nodes in layered columns">Auto layout</button>
        <button type="button" className="btn btn-sm" data-testid="revert-layout" onClick={revert} disabled={!dirty} title="Discard unsaved moves">Revert</button>
        <Badge tone={status.tone} className="ml-1" title="Layouts are stored separately; the SysML file is never changed.">
          <span data-testid="layout-status">{status.text}</span>
        </Badge>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Toggle testid="toggle-control" checked={prefs.show_control_flows} onChange={(v) => setPrefs((p) => ({ ...p, show_control_flows: v }))}>Control flows</Toggle>
          <Toggle testid="toggle-object" checked={prefs.show_object_flows} onChange={(v) => setPrefs((p) => ({ ...p, show_object_flows: v }))}>Object flows</Toggle>
          <Toggle checked={prefs.show_flow_labels} onChange={(v) => setPrefs((p) => ({ ...p, show_flow_labels: v }))}>Labels</Toggle>
          <Toggle checked={prefs.show_minimap} onChange={(v) => setPrefs((p) => ({ ...p, show_minimap: v }))}>Minimap</Toggle>
          <Toggle checked={prefs.snap_to_grid} onChange={(v) => setPrefs((p) => ({ ...p, snap_to_grid: v }))}>Snap</Toggle>
        </div>
      </div>
      {(notice || graph.skipped.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-[#fffaf0] px-3 py-1.5 text-[12px] text-warn">
          {notice}
          {graph.skipped.length > 0 && <span>⚠ {graph.skipped.length} relationship{graph.skipped.length > 1 ? 's' : ''} in this scope can’t be drawn because an endpoint is missing — see the Unresolved tab.</span>}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1" data-testid="diagram-canvas">
          <ReactFlow
            nodes={nodes} edges={displayEdges} nodeTypes={nodeTypes}
            onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
            nodesDraggable nodesConnectable={false} edgesReconnectable={false} deleteKeyCode={null}
            elementsSelectable minZoom={0.05} maxZoom={2.5}
            defaultViewport={scopeLayout?.viewport || undefined}
            fitView={!scopeLayout?.viewport} fitViewOptions={{ padding: 0.15 }}
            snapToGrid={prefs.snap_to_grid} snapGrid={[20, 20]}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="#cfd7e0" />
            <Controls showInteractive={false} position="bottom-left" />
            {prefs.show_minimap && (
              <MiniMap pannable zoomable position="bottom-right" nodeStrokeWidth={2}
                nodeColor={(n) => (n.type === 'action' ? '#9db8d6' : n.type === 'unresolved' ? '#e29a94' : '#2b3745')} />
            )}
            <Panel position="top-right"><Legend /></Panel>
          </ReactFlow>
        </div>
        {(inspectNode || inspectEdge) && (
          <aside className="w-[320px] shrink-0 overflow-y-auto border-l border-line bg-white" aria-label="Details" data-testid="inspector">
            {inspectNode && <ElementDetails model={model} id={inspectNode.data.elementId} mode="diagram" onSelect={selectFromInspector} />}
            {inspectEdge && <FlowDetails model={model} id={inspectEdge.data.flowId} mode="diagram" onSelect={selectFromInspector} />}
          </aside>
        )}
      </div>
    </div>
  )
}

/**
 * Diagram workspace. Owns scope + display preferences + the "saved layout" for this model, and remounts the
 * canvas when the scope changes. Layouts are persisted through the API, separately from the SysML model.
 */
export default function DiagramView({ model, layout, saveLayout, similarLayout, focus, onFocusHandled, toast }) {
  const scopes = useMemo(() => listScopes(model), [model])
  // `layout` (last layout persisted on the server) is owned by App and shared with the Sankey view.
  const startScope = layout?.active_scope && scopes.some((s) => s.id === layout.active_scope) ? layout.active_scope : defaultScope(model)
  const [scopeId, setScopeId] = useState(startScope)
  const [prefs, setPrefs] = useState(() => diagramPrefs(layout?.preferences))
  const [savedPrefs, setSavedPrefs] = useState(prefs)
  const [saving, setSaving] = useState(false)
  const [applied, setApplied] = useState(0) // bump -> remount canvas (e.g. similar layout applied)
  const [fromSimilar, setFromSimilar] = useState(null)
  const [bannerDismissed, setBannerDismissed] = useState(false)
  const dirtyRef = useRef(false)
  const app = useApp()

  const scopeLayout = (fromSimilar || layout)?.scopes?.[scopeId]
  const baselineIsSaved = !fromSimilar

  const switchScope = (id, focusTarget) => {
    if (id === scopeId) return
    if (dirtyRef.current && !window.confirm('You have unsaved layout changes in this diagram. Switch scope and discard them?')) return
    setScopeId(id)
    if (focusTarget) app.showInDiagram(focusTarget, id)
  }

  // Navigation requests (show in diagram / drill into nested action) may target another scope.
  useEffect(() => {
    if (focus?.scopeId && focus.scopeId !== scopeId) switchScope(focus.scopeId)
  }, [focus?.nonce]) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async ({ nodes, viewport }) => {
    setSaving(true)
    try {
      // Merged into the latest saved layout by the shared store: only this scope and the diagram's own preferences change.
      await saveLayout(model.model_id, { key: scopeId, scopeLayout: { nodes, viewport }, prefs, activeScope: scopeId, base: fromSimilar })
      setFromSimilar(null); setSavedPrefs(prefs)
      toast('Layout saved', 'ok')
      return true
    } catch (e) {
      toast(`Could not save layout: ${e.message}`, 'bad')
      return false
    } finally { setSaving(false) }
  }

  const prefsDirty = !prefsEqual(prefs, savedPrefs)
  const showBanner = similarLayout && !layout && !fromSimilar && !bannerDismissed

  const canvasKey = `${model.model_id}|${scopeId}|${applied}`
  return (
    <div className="flex h-full min-h-0 flex-col">
      {showBanner && (
        <div className="flex flex-wrap items-center gap-3 border-b border-[#c4dbf1] bg-accent-soft px-4 py-2 text-[13px]" data-testid="similar-banner">
          <span>A layout saved on {fmtTime(similarLayout.saved_at)} for an <b>earlier version</b> of “{similarLayout.filename}” exists. Elements that still exist keep their positions.</span>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => { setFromSimilar(similarLayout); setPrefs(diagramPrefs(similarLayout.preferences)); setApplied((n) => n + 1) }}>Apply it</button>
          <button type="button" className="btn btn-sm" onClick={() => setBannerDismissed(true)}>Dismiss</button>
        </div>
      )}
      {!scopeId ? (
        <div className="p-10 text-center text-ink-mute">This file contains no actions to draw.</div>
      ) : (
        <ReactFlowProvider key={canvasKey}>
          <Canvas
            onDirtyChange={(v) => { dirtyRef.current = v }}
            model={model} scopes={scopes} scopeId={scopeId} scopeLayout={scopeLayout} baselineIsSaved={baselineIsSaved}
            savedAt={layout?.scopes?.[scopeId] ? layout.saved_at : null} prefs={prefs} setPrefs={setPrefs} prefsDirty={prefsDirty} saving={saving} onSave={save}
            onSwitchScope={switchScope} focus={focus} onFocusHandled={onFocusHandled}
            notice={fromSimilar ? 'Layout applied from an earlier version of this file — save to keep it for this version.' : null}
          />
        </ReactFlowProvider>
      )}
    </div>
  )
}
