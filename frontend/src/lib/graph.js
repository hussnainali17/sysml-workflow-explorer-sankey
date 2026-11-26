// Pure functions: extracted SysML model (JSON) -> React Flow nodes/edges. No rendering, no network.
// Every node/edge produced here corresponds to something in the model; nothing is added.
import dagre from '@dagrejs/dagre'
import { MarkerType } from '@xyflow/react'

export const STEP_KINDS = new Set(['action', 'control_node', 'start', 'done', 'unresolved'])
export const BOUNDARY_PREFIX = '__boundary__:'

export const ACTION_W = 264
export const HEADER_H = 44
export const ROW_H = 24
const PAD_B = 10

// Ribbon palette for object flows (colour = source node). Control flows are always dark + dashed.
export const RIBBON_COLORS = ['#2a9d8f', '#d98e1f', '#4c78c9', '#c8553d', '#7b6bb5', '#4f9a62', '#cc5b88', '#5f7f93']
export const CONTROL_COLOR = '#2b3745'

export function colorFor(id) {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return RIBBON_COLORS[h % RIBBON_COLORS.length]
}

const cache = new WeakMap()
export function indexModel(model) {
  const hit = cache.get(model)
  if (hit) return hit
  const el = new Map(model.elements.map((e) => [e.id, e]))
  const port = new Map(model.ports.map((p) => [p.id, p]))
  const flow = new Map(model.flows.map((f) => [f.id, f]))
  const flowsByScope = new Map()
  for (const f of model.flows) {
    if (!flowsByScope.has(f.scope_id)) flowsByScope.set(f.scope_id, [])
    flowsByScope.get(f.scope_id).push(f)
  }
  const idx = { el, port, flow, flowsByScope }
  cache.set(model, idx)
  return idx
}

/** Ports an element exposes: its own plus those inherited from the definitions it is typed by. */
export function effectivePorts(idx, elId, seen = new Set()) {
  const e = idx.el.get(elId)
  if (!e || seen.has(elId)) return []
  const next = new Set(seen).add(elId)
  const out = new Map()
  for (const pid of e.ports) {
    const p = idx.port.get(pid)
    if (p) out.set(p.name, p)
  }
  for (const t of [...(e.typed_by || []), ...(e.specializes || [])]) {
    if (!t.target_id) continue
    for (const p of effectivePorts(idx, t.target_id, next)) if (!out.has(p.name)) out.set(p.name, p)
  }
  return [...out.values()]
}

export function stepChildren(idx, scopeId) {
  const s = idx.el.get(scopeId)
  return s ? s.children.map((c) => idx.el.get(c)).filter((c) => c && STEP_KINDS.has(c.kind)) : []
}

/** Containers that can be shown as a diagram (have at least one step inside), busiest first. */
export function listScopes(model) {
  const idx = indexModel(model)
  const out = []
  for (const e of model.elements) {
    const steps = stepChildren(idx, e.id).filter((c) => !c.implicit && c.kind !== 'unresolved')
    if (!steps.length) continue
    const fl = idx.flowsByScope.get(e.id) || []
    out.push({
      id: e.id, name: e.name || e.id, kind: e.kind, steps: steps.length,
      control: fl.filter((f) => f.kind === 'control').length,
      object: fl.filter((f) => f.kind === 'object').length,
    })
  }
  return out.sort((a, b) => b.control + b.object - (a.control + a.object) || b.steps - a.steps)
}

export function defaultScope(model) {
  return model.scopes?.[0]?.id ?? listScopes(model)[0]?.id ?? null
}

function dimsFor(el, rows) {
  if (el.kind === 'start') return { w: 28, h: 28 }
  if (el.kind === 'done') return { w: 34, h: 34 }
  if (el.kind === 'control_node') {
    return el.control_type === 'fork' || el.control_type === 'join' ? { w: 16, h: 96 } : { w: 56, h: 56 }
  }
  if (el.kind === 'unresolved') return { w: 230, h: 64 }
  return { w: ACTION_W, h: HEADER_H + Math.max(rows, 0) * ROW_H + PAD_B }
}

function nodeTypeFor(el) {
  if (el.kind === 'start' || el.kind === 'done') return 'terminal'
  if (el.kind === 'control_node') return 'control'
  if (el.kind === 'unresolved') return 'unresolved'
  return 'action'
}

/** Left column = target handles (inputs), right column = source handles (outputs). */
function splitPorts(ports, boundary) {
  const ins = ports.filter((p) => p.direction === 'in' || p.direction === 'inout')
  const outs = ports.filter((p) => p.direction === 'out' || p.direction === 'inout')
  // The enclosing action's own parameters are shown on two boundary nodes with mirrored roles:
  // its inputs feed the content (sources, right side of the 'in' node); its outputs collect results (sinks).
  if (boundary === 'in') return { left: [], right: ins }
  if (boundary === 'out') return { left: outs, right: [] }
  return { left: ins, right: outs }
}

export function buildScopeGraph(model, scopeId) {
  const idx = indexModel(model)
  const scope = idx.el.get(scopeId)
  if (!scope) return { nodes: [], edges: [], skipped: [], scope: null }

  const direct = new Map(stepChildren(idx, scopeId).map((e) => [e.id, e]))
  const boundaryIdFor = (role) => `${BOUNDARY_PREFIX}${role}:${scopeId}`
  const nodes = new Map()

  const makeNode = (el, id = el.id, boundary = null) => {
    const ports = effectivePorts(idx, el.id)
    const { left, right } = splitPorts(ports, boundary)
    const rows = Math.max(left.length, right.length)
    const { w, h } = dimsFor(el, rows)
    const nested = boundary ? 0 : stepChildren(idx, el.id).filter((c) => !c.implicit).length
    const mark = (p) => ({
      id: p.id, name: p.name, direction: p.direction, type: p.item_type?.text || null,
      connected: (p.flows_in?.length || 0) + (p.flows_out?.length || 0) > 0,
    })
    nodes.set(id, {
      id, type: boundary ? 'action' : nodeTypeFor(el), position: { x: 0, y: 0 }, width: w, height: h,
      data: {
        elementId: el.id, label: boundary ? `${el.name || el.id} ${boundary === 'in' ? 'inputs' : 'outputs'}` : el.name || el.id, kind: boundary ? 'boundary' : el.kind,
        controlType: el.control_type, implicit: el.implicit, unresolved: el.unresolved, boundary,
        typedBy: (el.typed_by || []).map((t) => t.text), doc: el.doc, nested,
        left: left.map(mark), right: right.map(mark), w, h,
      },
    })
    return nodes.get(id)
  }

  for (const el of direct.values()) makeNode(el)

  // An endpoint deeper than a direct child is shown on its ancestor that is a direct child (lifted).
  const lift = (id, role) => {
    let cur = id
    while (cur) {
      if (cur === scopeId) {
        const key = role === 'source' ? 'in' : 'out'
        const bid = boundaryIdFor(key)
        if (!nodes.has(bid)) makeNode(scope, bid, key)
        return bid
      }
      if (direct.has(cur)) return cur
      cur = idx.el.get(cur)?.parent_id
    }
    return null
  }

  const edges = []
  const skipped = []
  for (const f of idx.flowsByScope.get(scopeId) || []) {
    if (!f.source_id || !f.target_id) { skipped.push({ flow: f, reason: 'endpoint missing' }); continue }
    const s = lift(f.source_id, 'source')
    const t = lift(f.target_id, 'target')
    if (!s || !t) { skipped.push({ flow: f, reason: 'endpoint outside this scope' }); continue }
    const sNode = nodes.get(s)
    const tNode = nodes.get(t)
    const lifted = s !== f.source_id || t !== f.target_id

    if (f.kind === 'control') {
      edges.push({
        id: f.id, source: s, target: t, sourceHandle: 'ctl-out', targetHandle: 'ctl-in', type: 'default',
        markerEnd: { type: MarkerType.ArrowClosed, color: CONTROL_COLOR, width: 16, height: 16 },
        style: { stroke: CONTROL_COLOR, strokeWidth: 1.8, strokeDasharray: '7 5' },
        label: f.guard || undefined,
        data: { kind: 'control', flowId: f.id, lifted, unresolved: !f.resolved },
      })
    } else {
      const sp = f.source_port_id && sNode.data.right.some((p) => p.id === f.source_port_id) ? f.source_port_id : null
      const tp = f.target_port_id && tNode.data.left.some((p) => p.id === f.target_port_id) ? f.target_port_id : null
      const color = f.resolved ? colorFor(s) : '#b4322a'
      const itemName = f.source_port_id ? idx.port.get(f.source_port_id)?.name : null
      const tgtName = f.target_port_id ? idx.port.get(f.target_port_id)?.name : null
      edges.push({
        id: f.id, source: s, target: t, sourceHandle: sp ? `out:${sp}` : 'obj-out', targetHandle: tp ? `in:${tp}` : 'obj-in',
        type: 'default',
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 12, height: 12 },
        style: { stroke: color, strokeWidth: 5, opacity: 0.62, ...(f.resolved ? {} : { strokeDasharray: '3 4' }) },
        label: itemName && tgtName && itemName !== tgtName ? `${itemName} → ${tgtName}` : itemName || f.name || undefined,
        data: { kind: 'object', flowId: f.id, lifted, unresolved: !f.resolved, name: f.name },
      })
    }
  }
  return { nodes: [...nodes.values()], edges, skipped, scope }
}

/** Layered left-to-right layout (Sankey-like columns). Cycle-safe (dagre removes back edges internally). */
export function autoLayout(nodes, edges) {
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: 'LR', nodesep: 30, ranksep: 100, marginx: 40, marginy: 40, ranker: 'network-simplex' })
  g.setDefaultEdgeLabel(() => ({}))
  for (const n of nodes) g.setNode(n.id, { width: n.width, height: n.height })
  for (const e of edges) if (g.hasNode(e.source) && g.hasNode(e.target)) g.setEdge(e.source, e.target)
  dagre.layout(g)
  return nodes.map((n) => {
    const p = g.node(n.id)
    return { ...n, position: { x: Math.round(p.x - n.width / 2), y: Math.round(p.y - n.height / 2) } }
  })
}
