import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { buildSankeyGraph, WIDTH_RULE } from '../lib/sankey.js'
import { clamp, connectedSet, feedbackPath, fitTransform, layoutSankey, linkPath, NODE_W, zoomAt } from '../lib/sankeyLayout.js'
import { colorFor, defaultScope, listScopes } from '../lib/graph.js'
import { indexModel, scopeForElement } from '../lib/model.js'
import { positionsEqual, sankeyKey, sankeyPrefs } from '../lib/layout.js'
import { ElementDetails, FlowDetails } from '../components/Inspector.jsx'
import { Badge, Empty } from '../components/ui.jsx'
import { useApp } from '../ctx.js'

const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '')
const prefsEqual = (a, b) => Object.keys({ ...a, ...b }).every((k) => a[k] === b[k])
const trunc = (s, n = 26) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const CAPTION = 'Data flow only: control flows (first … then), start/done and fork/join/merge nodes are not shown — the Diagram view shows execution order.'

function Toggle({ checked, onChange, children, testid }) {
  return (
    <label className="inline-flex cursor-pointer select-none items-center gap-1.5 rounded-md border border-line bg-white px-2 py-1 text-xs hover:bg-canvas">
      <input type="checkbox" data-testid={testid} checked={checked} onChange={(e) => onChange(e.target.checked)} className="accent-[#0b5cad]" />
      {children}
    </label>
  )
}

function ScopeSelect({ scopes, scopeId, onChange }) {
  return (
    <select aria-label="Sankey scope" data-testid="sankey-scope-select" value={scopeId} onChange={(e) => onChange(e.target.value)}
      className="h-8 min-w-[200px] max-w-[420px] rounded-md border border-line bg-white px-2 text-[13px]" disabled={scopes.length < 2}>
      {scopes.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.steps} steps, {s.object} object flows)</option>)}
    </select>
  )
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-line bg-white px-3 py-1.5 text-[11.5px] text-ink-soft" aria-label="Legend" data-testid="sankey-legend">
      <span className="font-medium text-ink">{WIDTH_RULE}</span>
      <span className="flex items-center gap-1.5">
        <svg width="34" height="12" aria-hidden="true"><defs><linearGradient id="lg-demo"><stop offset="0" stopColor="#2a9d8f" /><stop offset="1" stopColor="#4c78c9" /></linearGradient></defs><rect x="0" y="2" width="34" height="8" fill="url(#lg-demo)" opacity=".6" /></svg>
        ribbon = object flow(s) between two actions
      </span>
      <span className="flex items-center gap-1.5">
        <svg width="34" height="12" aria-hidden="true"><path d="M1 6h32" stroke="#2b3745" strokeWidth="2" strokeDasharray="5 4" /></svg>
        dashed = feedback flow (closes a loop)
      </span>
    </div>
  )
}

function Canvas({ model, scopes, scopeId, graph, savedScope, savedAt, prefs, setPrefs, prefsDirty, onRevertPrefs, saving, onSave, onSwitchScope, onDirtyChange, focus, onFocusHandled }) {
  const app = useApp()
  const idx = useMemo(() => indexModel(model), [model])
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const validIds = useMemo(() => new Set(graph.nodes.map((n) => n.id)), [graph])
  const savedPositions = useMemo(() => {
    const out = {}
    for (const [id, p] of Object.entries(savedScope?.nodes || {})) if (validIds.has(id) && Number.isFinite(p.x) && Number.isFinite(p.y)) out[id] = { x: p.x, y: p.y }
    return out
  }, [savedScope, validIds])

  const [positions, setPositions] = useState(savedPositions) // manual overrides only
  const [baseline, setBaseline] = useState(savedPositions)
  const [sel, setSel] = useState(null) // {kind:'node'|'link', id}
  const [selFlow, setSelFlow] = useState(null)
  const [hover, setHover] = useState(null)
  const [find, setFind] = useState('')
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [view, setView] = useState(null) // {k, x, y}
  const wrapRef = useRef(null)
  const svgRef = useRef(null)
  const drag = useRef(null)
  const handled = useRef(null)

  const layout = useMemo(() => layoutSankey(graph, { padding: prefs.sankey_node_padding, positions }), [graph, prefs.sankey_node_padding, positions])
  const allLinks = useMemo(() => [...layout.links, ...layout.feedback], [layout])

  const dirty = !positionsEqual(positions, baseline) || prefsDirty
  useEffect(() => { onDirtyChange?.(dirty); return () => onDirtyChange?.(false) }, [dirty]) // eslint-disable-line react-hooks/exhaustive-deps

  // Container size -> initial fit (or saved viewport).
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return undefined
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    if (view || size.w <= 0 || size.h <= 0) return
    const vp = savedScope?.viewport
    setView(vp && vp.zoom > 0 ? { k: vp.zoom, x: vp.x, y: vp.y } : fitTransform(layout.W, layout.H, size))
  }, [size]) // eslint-disable-line react-hooks/exhaustive-deps
  const fit = useCallback(() => { if (size.w > 0) setView(fitTransform(layout.W, layout.H, size)) }, [layout.W, layout.H, size])

  // Wheel zoom around the cursor (non-passive so the page does not scroll).
  useEffect(() => {
    const el = svgRef.current
    if (!el) return undefined
    const onWheel = (e) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      setView((v) => (v ? zoomAt(v, Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top) : v))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const v = view || { k: 1, x: 0, y: 0 }
  const toGraph = (e) => {
    const r = svgRef.current.getBoundingClientRect()
    return { x: (e.clientX - r.left - v.x) / v.k, y: (e.clientY - r.top - v.y) / v.k }
  }

  // ---- pointer interaction: node drag (X and Y), background pan --------------------------------
  const onNodeDown = (e, n) => {
    if (e.button !== 0 || !view) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const p = toGraph(e)
    drag.current = { type: 'node', id: n.id, sx: e.clientX, sy: e.clientY, ox: p.x - n.x0, oy: p.y - n.y0, h: n.y1 - n.y0, moved: false }
    setSel({ kind: 'node', id: n.id })
  }
  const onBgDown = (e) => {
    if (e.button !== 0 || !view) return
    svgRef.current.setPointerCapture?.(e.pointerId)
    drag.current = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false }
  }
  const onMove = (e) => {
    const d = drag.current
    if (!d) return
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 3) return
    d.moved = true
    if (d.type === 'pan') { setView((cur) => cur && { ...cur, x: d.vx + e.clientX - d.sx, y: d.vy + e.clientY - d.sy }); return }
    const p = toGraph(e)
    const x = clamp(p.x - d.ox, 0, layout.W - NODE_W)
    const y = clamp(p.y - d.oy, 0, Math.max(0, layout.H - d.h))
    setPositions((ps) => ({ ...ps, [d.id]: { x, y } })) // layoutSankey re-routes the ribbons on every move
  }
  const onUp = () => {
    const d = drag.current
    drag.current = null
    if (d?.type === 'pan' && !d.moved) setSel(null)
  }

  const selectLink = (l) => { setSel({ kind: 'link', id: l.id }); setSelFlow(l.flowIds[0]) }
  const nodeForElement = useCallback((elementId) => {
    const byEl = new Map(layout.nodes.map((n) => [n.elementId, n]))
    let cur = elementId
    while (cur) {
      const n = byEl.get(cur)
      if (n && !n.boundary) return n
      cur = idx.el.get(cur)?.parent_id || idx.port.get(cur)?.owner_id
    }
    return null
  }, [layout.nodes, idx])

  const centerOn = (n) => {
    if (!view) return
    setView({ ...view, x: size.w / 2 - ((n.x0 + n.x1) / 2) * view.k, y: size.h / 2 - ((n.y0 + n.y1) / 2) * view.k })
  }

  const locate = useCallback((t) => {
    if (t.type === 'flow') {
      const l = allLinks.find((x) => x.flowIds.includes(t.id))
      if (!l) return false
      setSel({ kind: 'link', id: l.id }); setSelFlow(t.id)
      return true
    }
    const n = nodeForElement(t.id)
    if (!n) return false
    setSel({ kind: 'node', id: n.id })
    return true
  }, [allLinks, nodeForElement])

  // "Show in Sankey" requests from the data view / other inspectors.
  useEffect(() => {
    if (!focus || handled.current === focus.nonce) return
    if (focus.scopeId && focus.scopeId !== scopeId) return
    handled.current = focus.nonce
    if (!focus.target) { onFocusHandled(focus.nonce, true); return }
    onFocusHandled(focus.nonce, locate(focus.target))
  }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps

  const selectFromInspector = (t) => {
    if (locate(t)) return
    const target = t.type === 'flow' ? idx.flow.get(t.id)?.scope_id : scopeForElement(model, scopes, t.id)
    if (target && target !== scopeId) onSwitchScope(target, t)
    else app.showInData(t)
  }

  const doFind = (value) => {
    setFind(value)
    const n = layout.nodes.find((x) => x.label === value)
    if (n) { setSel({ kind: 'node', id: n.id }); centerOn(n) }
  }

  const autoLayout = () => { setPositions({}); setSel(null); setTimeout(() => setView(fitTransform(layout.W, layout.H, size)), 0) }
  const revert = () => { setPositions(baseline); onRevertPrefs() }
  const doSave = async () => {
    const nodes = Object.fromEntries(Object.entries(positions).map(([id, p]) => [id, { x: Math.round(p.x), y: Math.round(p.y) }]))
    const ok = await onSave({ nodes, viewport: view ? { x: view.x, y: view.y, zoom: view.k } : undefined })
    if (ok) { setPositions(nodes); setBaseline(nodes) }
  }

  const active = hover || sel
  const conn = useMemo(() => connectedSet(layout, active), [layout, active?.kind, active?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const inspectNode = sel?.kind === 'node' ? layout.nodes.find((n) => n.id === sel.id) : null
  const inspectLink = sel?.kind === 'link' ? allLinks.find((l) => l.id === sel.id) : null
  const status = dirty ? { tone: 'amber', text: 'Unsaved changes' }
    : savedAt ? { tone: 'green', text: `Layout saved · ${fmtTime(savedAt)}` }
      : { tone: 'gray', text: 'Automatic layout (nothing saved yet)' }

  const linkTitle = (l) => `${l.source.label} -> ${l.target.label}: ${l.items.join(', ')} (${l.value})\n${l.flows.map((f) => `${f.from} -> ${f.to}`).join('\n')}`
  const linkOpacity = (l) => {
    if (!conn.any) return 0.5
    if (active?.kind === 'link' && active.id === l.id) return 0.92
    return conn.links.has(l.id) ? 0.72 : 0.07
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-white px-3 py-2" data-testid="sankey-toolbar">
        <ScopeSelect scopes={scopes} scopeId={scopeId} onChange={onSwitchScope} />
        <input list="sankey-find-nodes" value={find} onChange={(e) => doFind(e.target.value)} placeholder="Find node…" aria-label="Find node in Sankey"
          className="h-8 w-44 rounded-md border border-line bg-white px-2.5 text-[13px] placeholder:text-ink-mute" />
        <datalist id="sankey-find-nodes">{layout.nodes.map((n) => <option key={n.id} value={n.label} />)}</datalist>
        <div className="mx-1 h-5 w-px bg-line" />
        <button type="button" className="btn btn-primary btn-sm" data-testid="sankey-save-layout" onClick={doSave} disabled={saving}>{saving ? 'Saving…' : 'Save layout'}</button>
        <button type="button" className="btn btn-sm" data-testid="sankey-auto-layout" onClick={autoLayout} title="Discard manual positions and re-arrange automatically">Auto layout</button>
        <button type="button" className="btn btn-sm" data-testid="sankey-revert-layout" onClick={revert} disabled={!dirty} title="Discard unsaved changes">Revert</button>
        <button type="button" className="btn btn-sm" data-testid="sankey-fit" onClick={fit} title="Fit the whole diagram in view">Fit</button>
        <Badge tone={status.tone} className="ml-1" title="Layouts are stored separately; the SysML file is never changed.">
          <span data-testid="sankey-layout-status">{status.text}</span>
        </Badge>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Toggle testid="sankey-toggle-labels" checked={prefs.sankey_show_labels} onChange={(c) => setPrefs((p) => ({ ...p, sankey_show_labels: c }))}>Labels</Toggle>
          <label className="inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-2 py-1 text-xs">
            Spacing
            <input type="range" min="8" max="40" step="2" value={prefs.sankey_node_padding} aria-label="Node spacing" data-testid="sankey-padding"
              onChange={(e) => setPrefs((p) => ({ ...p, sankey_node_padding: +e.target.value }))} className="w-20 accent-[#0b5cad]" />
          </label>
        </div>
      </div>
      <div className="border-b border-line bg-[#f7f9fb] px-3 py-1.5 text-[12px] text-ink-soft" data-testid="sankey-caption">{CAPTION}</div>
      <Legend />
      {graph.notices.length > 0 && (
        <div className="flex flex-col gap-0.5 border-b border-line bg-[#fffaf0] px-3 py-1.5 text-[12px] text-warn" data-testid="sankey-notices">
          {graph.notices.map((n) => <div key={n.id} data-testid={`sankey-notice-${n.id}`}>{n.tone === 'warn' ? '⚠ ' : 'ℹ '}{n.text}</div>)}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div ref={wrapRef} className="relative min-w-0 flex-1 overflow-hidden bg-white" data-testid="sankey-canvas">
          <svg ref={svgRef} role="img" aria-label="Sankey diagram of object flows between actions" data-testid="sankey-svg"
            width="100%" height="100%" style={{ touchAction: 'none', display: 'block', cursor: drag.current?.type === 'pan' ? 'grabbing' : 'grab' }}
            onPointerDown={onBgDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
            <defs>
              {layout.links.map((l, i) => (
                <linearGradient key={l.id} id={`${uid}g${i}`} gradientUnits="userSpaceOnUse" x1={l.source.x1} x2={l.target.x0} y1="0" y2="0">
                  <stop offset="0" stopColor={colorFor(l.source.id)} /><stop offset="1" stopColor={colorFor(l.target.id)} />
                </linearGradient>
              ))}
              <marker id={`${uid}arrow`} viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto"><path d="M0 0L10 5L0 10z" fill="#2b3745" /></marker>
            </defs>
            <g transform={`translate(${v.x},${v.y}) scale(${v.k})`} visibility={view ? 'visible' : 'hidden'}>
              <rect x="0" y="0" width={layout.W} height={layout.H} fill="#fbfcfd" stroke="#e1e6ec" strokeDasharray="4 4" />
              <g data-testid="sankey-links">
                {layout.links.map((l, i) => (
                  <g key={l.id} data-testid="sankey-link" data-link-id={l.id} data-value={l.value} style={{ cursor: 'pointer' }}
                    onPointerDown={(e) => { e.stopPropagation(); selectLink(l) }}
                    onPointerEnter={() => setHover({ kind: 'link', id: l.id })} onPointerLeave={() => setHover(null)}>
                    <title>{linkTitle(l)}</title>
                    <path d={linkPath(l)} fill="none" stroke="transparent" strokeWidth={Math.max(l.width, 12)} />
                    <path className="sankey-ribbon" data-testid="sankey-ribbon" data-link-id={l.id} data-value={l.value} d={linkPath(l)} fill="none"
                      stroke={`url(#${uid}g${i})`} strokeWidth={l.width} strokeOpacity={linkOpacity(l)} style={{ pointerEvents: 'none', transition: 'stroke-opacity .12s' }} />
                  </g>
                ))}
                {layout.feedback.map((l) => (
                  <g key={l.id} data-testid="sankey-link" data-link-id={l.id} data-value={l.value} style={{ cursor: 'pointer' }}
                    onPointerDown={(e) => { e.stopPropagation(); selectLink(l) }}
                    onPointerEnter={() => setHover({ kind: 'link', id: l.id })} onPointerLeave={() => setHover(null)}>
                    <title>{`Feedback flow\n${linkTitle(l)}`}</title>
                    <path d={feedbackPath(l)} fill="none" stroke="transparent" strokeWidth="12" />
                    <path className="sankey-ribbon" data-testid="sankey-ribbon" data-feedback="true" data-link-id={l.id} data-value={l.value} d={feedbackPath(l)} fill="none"
                      stroke={colorFor(l.source.id)} strokeWidth="2.5" strokeDasharray="6 5" markerEnd={`url(#${uid}arrow)`}
                      strokeOpacity={conn.any ? (conn.links.has(l.id) ? 1 : 0.15) : 0.85} style={{ pointerEvents: 'none' }} />
                  </g>
                ))}
              </g>
              <g data-testid="sankey-nodes">
                {layout.nodes.map((n) => {
                  const left = n.x0 > layout.W - 220
                  const isSel = sel?.kind === 'node' && sel.id === n.id
                  return (
                    <g key={n.id} data-testid="sankey-node" data-node-id={n.id} tabIndex={0} role="button" aria-label={n.label}
                      style={{ cursor: 'grab', opacity: conn.any && !conn.nodes.has(n.id) ? 0.35 : 1, outline: 'none' }}
                      onPointerDown={(e) => onNodeDown(e, n)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel({ kind: 'node', id: n.id }) } }}
                      onPointerEnter={() => setHover({ kind: 'node', id: n.id })} onPointerLeave={() => setHover(null)}>
                      <title>{`${n.label}${n.boundary ? ' (scope boundary)' : ''}`}</title>
                      <rect className="sankey-bar" data-testid="sankey-bar" x={n.x0} y={n.y0} width={n.x1 - n.x0} height={n.y1 - n.y0} rx="2"
                        fill={colorFor(n.id)} stroke={isSel ? '#0b5cad' : '#2b3745'} strokeWidth={isSel ? 2.5 : 0.6} />
                      {prefs.sankey_show_labels && (
                        <text x={left ? n.x0 - 6 : n.x1 + 6} y={(n.y0 + n.y1) / 2} dy="0.35em" textAnchor={left ? 'end' : 'start'}
                          fontSize="11.5" fill="#2b3745" stroke="#fff" strokeWidth="3" paintOrder="stroke" style={{ pointerEvents: 'none', userSelect: 'none' }}>
                          {trunc(n.label)}
                        </text>
                      )}
                    </g>
                  )
                })}
              </g>
            </g>
          </svg>
        </div>
        {(inspectNode || inspectLink) && (
          <aside className="w-[320px] shrink-0 overflow-y-auto border-l border-line bg-white" aria-label="Details" data-testid="sankey-inspector">
            {inspectNode && <ElementDetails model={model} id={inspectNode.elementId} mode="sankey" onSelect={selectFromInspector} />}
            {inspectLink && (
              <>
                <div className="px-4 py-3 text-[13px]" data-testid="sankey-link-summary">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-mute">Ribbon{inspectLink.feedback ? ' · feedback' : ''}</div>
                  <div className="mt-1 break-words font-semibold">{inspectLink.source.label} → {inspectLink.target.label}</div>
                  <div className="mt-0.5 text-ink-soft">{inspectLink.value} flow{inspectLink.value === 1 ? '' : 's'}: {inspectLink.items.join(', ')}</div>
                  {inspectLink.flows.length > 1 && (
                    <ul className="mt-2 space-y-1" data-testid="sankey-flow-list">
                      {inspectLink.flows.map((f) => (
                        <li key={f.id}>
                          <button type="button" aria-pressed={selFlow === f.id} onClick={() => setSelFlow(f.id)}
                            className={`w-full rounded border px-2 py-1 text-left text-[12px] ${selFlow === f.id ? 'border-accent bg-accent-soft' : 'border-line hover:bg-canvas'}`}>
                            <span className="font-medium">{f.name || f.item}</span>
                            <span className="block text-ink-mute">{f.from} → {f.to}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="border-t border-line"><FlowDetails model={model} id={selFlow || inspectLink.flowIds[0]} mode="sankey" onSelect={selectFromInspector} /></div>
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}

/**
 * Sankey workspace: nodes = actions, ribbons = object flows (width = number of flows; SysML flows carry no quantities).
 * Owns scope + preferences; the saved layout itself is shared with the Diagram view (owned by App). Sankey positions
 * are stored under "sankey:<scopeId>" and preferences under flat `sankey_*` keys, so the two views never collide.
 */
export default function SankeyView({ model, layout, saveLayout, focus, onFocusHandled, toast }) {
  const scopes = useMemo(() => listScopes(model), [model])
  const [scopeId, setScopeId] = useState(() => {
    const saved = layout?.preferences?.sankey_scope
    return saved && scopes.some((s) => s.id === saved) ? saved : scopes.find((s) => s.object > 0)?.id ?? defaultScope(model)
  })
  const [prefs, setPrefs] = useState(() => sankeyPrefs(layout?.preferences))
  const [savedPrefs, setSavedPrefs] = useState(prefs)
  const [saving, setSaving] = useState(false)
  const dirtyRef = useRef(false)
  const app = useApp()

  const graph = useMemo(() => (scopeId ? buildSankeyGraph(model, scopeId) : null), [model, scopeId])
  const key = scopeId ? sankeyKey(scopeId) : null
  const savedScope = key ? layout?.scopes?.[key] : null

  const switchScope = (id, focusTarget) => {
    if (id === scopeId) return
    if (dirtyRef.current && !window.confirm('You have unsaved layout changes in this Sankey. Switch scope and discard them?')) return
    setScopeId(id)
    setPrefs(savedPrefs)
    if (focusTarget) app.showInSankey(focusTarget, id)
  }
  useEffect(() => {
    if (focus?.scopeId && focus.scopeId !== scopeId) switchScope(focus.scopeId)
  }, [focus?.nonce]) // eslint-disable-line react-hooks/exhaustive-deps

  // A focus request for a scope with no ribbons cannot be located: answer it so it does not linger.
  useEffect(() => {
    if (focus && graph && graph.links.length === 0 && (!focus.scopeId || focus.scopeId === scopeId)) onFocusHandled(focus.nonce, focus.target ? false : true)
  }, [focus?.nonce, graph]) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async ({ nodes, viewport }) => {
    setSaving(true)
    try {
      // Merged into the latest saved layout by the shared store: only this scope and the sankey_* preferences change.
      await saveLayout(model.model_id, { key, scopeLayout: { nodes, ...(viewport ? { viewport } : {}) }, prefs: { ...prefs, sankey_scope: scopeId } })
      setSavedPrefs(prefs)
      toast('Sankey layout saved', 'ok')
      return true
    } catch (e) {
      toast(`Could not save layout: ${e.message}`, 'bad')
      return false
    } finally { setSaving(false) }
  }

  if (!scopeId || !graph) {
    return <div className="p-10 text-center text-ink-mute" data-testid="sankey-empty">This file contains no actions to draw.</div>
  }
  if (graph.links.length === 0) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-white" data-testid="sankey-view">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2"><ScopeSelect scopes={scopes} scopeId={scopeId} onChange={switchScope} /></div>
        <div className="border-b border-line bg-[#f7f9fb] px-3 py-1.5 text-[12px] text-ink-soft">{CAPTION}</div>
        <div data-testid="sankey-empty">
          <Empty title="No object flows in this scope">
            Sankey ribbons come from object flows (<code>flow … from … to …</code>). This scope has none, so there is nothing to draw — try another scope, or use the Diagram view for its control flow.
          </Empty>
          {graph.notices.length > 0 && <div className="mx-auto max-w-xl px-4 text-center text-[12px] text-warn">{graph.notices.map((n) => <div key={n.id}>{n.text}</div>)}</div>}
        </div>
      </div>
    )
  }
  return (
    <Canvas
      key={`${model.model_id}|${scopeId}`}
      model={model} scopes={scopes} scopeId={scopeId} graph={graph} savedScope={savedScope}
      savedAt={savedScope ? layout?.saved_at : null}
      prefs={prefs} setPrefs={setPrefs} prefsDirty={!prefsEqual(prefs, savedPrefs)} onRevertPrefs={() => setPrefs(savedPrefs)}
      saving={saving} onSave={save} onSwitchScope={switchScope} onDirtyChange={(d) => { dirtyRef.current = d }}
      focus={focus} onFocusHandled={onFocusHandled}
    />
  )
}
