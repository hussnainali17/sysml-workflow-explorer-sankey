// Pure functions: extracted SysML model -> Sankey nodes/links. No rendering, no network, no d3.
// Nodes are the actions of the scope; links are OBJECT flows grouped per (source, target) pair.
// SysML flows carry no quantities, so a link's value is the NUMBER OF FLOWS it merges (each counts 1).
// Nothing here is invented: every node and every flow id comes from buildScopeGraph(), i.e. from the model.
import { buildScopeGraph, indexModel } from './graph.js'
import { endpointLabel } from './model.js'

export const WIDTH_RULE = 'Ribbon width = number of flows. SysML flows carry no quantities.'

/** A flow's weight: a numeric `value` if the model ever carries one, otherwise 1 (it counts once). */
export const flowWeight = (f) => (typeof f?.value === 'number' && Number.isFinite(f.value) && f.value > 0 ? f.value : 1)

/**
 * Back-edges of a directed graph (DFS, deterministic: node order, then link order).
 * d3-sankey throws on circular links, so these are kept out of the layout and drawn separately.
 */
export function findFeedbackLinks(nodeIds, links) {
  const out = new Map(nodeIds.map((id) => [id, []]))
  for (const l of links) out.get(l.source)?.push(l)
  const state = new Map() // undefined = unvisited, 1 = on the DFS stack, 2 = finished
  const back = new Set()
  for (const root of nodeIds) {
    if (state.get(root)) continue
    const stack = [{ id: root, i: 0 }]
    state.set(root, 1)
    while (stack.length) {
      const top = stack[stack.length - 1]
      const edges = out.get(top.id) || []
      if (top.i >= edges.length) { state.set(top.id, 2); stack.pop(); continue }
      const l = edges[top.i++]
      const s = state.get(l.target)
      if (s === 1) back.add(l.id) // target is on the current path -> closes a cycle (also covers self-loops)
      else if (!s) { state.set(l.target, 1); stack.push({ id: l.target, i: 0 }) }
    }
  }
  return back
}

/** @returns {{nodes: object[], links: object[], notices: object[]}} */
export function buildSankeyGraph(model, scopeId) {
  const g = buildScopeGraph(model, scopeId)
  const idx = indexModel(model)

  // Actions only (plus the scope-boundary nodes, kept below only when a ribbon touches them).
  // start / done / fork / join / merge / decision nodes and unresolved placeholders are not actions.
  const actionNodes = g.nodes.filter((n) => n.type === 'action')
  const actionIds = new Set(actionNodes.map((n) => n.id))

  const groups = new Map() // "source\u0000target" -> link
  let notDrawn = 0 // object flows that cannot become a ribbon (unresolved, or an endpoint that is not an action)
  let numeric = 0
  for (const e of g.edges) {
    if (e.data.kind !== 'object') continue // control flows: execution order only, stays on the Diagram view
    if (e.data.unresolved || !actionIds.has(e.source) || !actionIds.has(e.target)) { notDrawn++; continue }
    const f = idx.flow.get(e.data.flowId)
    if (!f) { notDrawn++; continue }
    if (typeof f.value === 'number') numeric++
    const key = `${e.source}\u0000${e.target}`
    if (!groups.has(key)) {
      groups.set(key, { id: `${e.source}=>${e.target}`, source: e.source, target: e.target, value: 0, flowIds: [], flows: [], items: [], unresolved: false, feedback: false })
    }
    const l = groups.get(key)
    const srcPort = f.source_port_id ? idx.port.get(f.source_port_id)?.name : null
    const item = srcPort || f.name || 'flow'
    l.value += flowWeight(f)
    l.flowIds.push(f.id)
    if (!l.items.includes(item)) l.items.push(item)
    l.flows.push({
      id: f.id, name: f.name || null, item,
      from: endpointLabel(idx, f.source_id, f.source_port_id),
      to: endpointLabel(idx, f.target_id, f.target_port_id),
      lifted: e.data.lifted,
    })
  }
  const links = [...groups.values()]

  // Boundary nodes appear only if some ribbon uses them; ordinary actions always appear (isolated ones stay visible).
  const used = new Set(links.flatMap((l) => [l.source, l.target]))
  const nodes = actionNodes
    .filter((n) => !n.data.boundary || used.has(n.id))
    .map((n) => ({
      id: n.id, label: n.data.label, elementId: n.data.elementId, boundary: n.data.boundary || null,
      kind: n.data.boundary ? 'boundary' : 'action',
    }))

  // Cycles: mark back-edges; they are excluded from the layout and drawn dashed by the view.
  const back = findFeedbackLinks(nodes.map((n) => n.id), links)
  for (const l of links) l.feedback = back.has(l.id)

  const notices = []
  if (notDrawn > 0) {
    notices.push({
      id: 'not-drawn', tone: 'warn', count: notDrawn,
      text: `${notDrawn} object flow${notDrawn > 1 ? 's' : ''} can’t be drawn as a ribbon (unresolved or missing endpoint) — see the Unresolved tab.`,
    })
  }
  const skippedObj = g.skipped.filter((s) => s.flow.kind === 'object').length
  if (skippedObj > 0) {
    notices.push({
      id: 'skipped', tone: 'warn', count: skippedObj,
      text: `${skippedObj} object flow${skippedObj > 1 ? 's' : ''} in this scope ${skippedObj > 1 ? 'have' : 'has'} an endpoint that is missing or outside the scope — see the Unresolved tab.`,
    })
  }
  const feedbackFlows = links.filter((l) => l.feedback).reduce((n, l) => n + l.flowIds.length, 0)
  if (feedbackFlows > 0) {
    notices.push({
      id: 'feedback', tone: 'info', count: feedbackFlows,
      text: `${feedbackFlows} feedback flow${feedbackFlows > 1 ? 's' : ''} drawn dashed (they close a loop, so they are kept out of the column layout).`,
    })
  }
  if (numeric > 0) {
    notices.push({
      id: 'quantities', tone: 'info', count: numeric,
      text: `${numeric} flow${numeric > 1 ? 's' : ''} carry${numeric > 1 ? '' : 's'} a numeric value in the model; ribbons using them are weighted by that value.`,
    })
  }
  return { nodes, links, notices }
}
