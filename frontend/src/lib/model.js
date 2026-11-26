// Read-only helpers over the extracted model, shared by the data view and the diagram inspector.
import { indexModel, STEP_KINDS } from './graph.js'

export { indexModel, STEP_KINDS }
export const tail = (id) => (id || '').split('::').pop()

export function elLabel(idx, id) {
  if (!id) return '—'
  const e = idx.el.get(id)
  return e?.name || tail(id)
}
export function portLabel(idx, pid) {
  const p = idx.port.get(pid)
  return p ? `${elLabel(idx, p.owner_id)}.${p.name}` : tail(pid)
}
export function endpointLabel(idx, nodeId, portId) {
  if (portId) return portLabel(idx, portId)
  return nodeId ? elLabel(idx, nodeId) : '—'
}

/** Which flows touch this element (exact id) - used for control in/out and object in/out lists. */
export function elementFlows(model, id) {
  const r = { controlIn: [], controlOut: [], objectIn: [], objectOut: [] }
  for (const f of model.flows) {
    if (f.target_id === id) (f.kind === 'control' ? r.controlIn : r.objectIn).push(f)
    if (f.source_id === id) (f.kind === 'control' ? r.controlOut : r.objectOut).push(f)
  }
  return r
}

/** Flows attached to one port, with the element/port at the other end. */
export function portConnections(model, idx, port) {
  const out = []
  for (const f of model.flows) {
    if (f.kind !== 'object') continue
    if (f.source_port_id === port.id) out.push({ flow: f, dir: 'out', otherNode: f.target_id, otherPort: f.target_port_id })
    if (f.target_port_id === port.id) out.push({ flow: f, dir: 'in', otherNode: f.source_id, otherPort: f.source_port_id })
  }
  return out
}

/** Nearest container (ancestor) that can be opened as a diagram scope for this element. */
export function scopeForElement(model, scopes, id) {
  const idx = indexModel(model)
  const ok = new Set(scopes.map((s) => s.id))
  let cur = idx.el.get(id)?.parent_id
  while (cur) {
    if (ok.has(cur)) return cur
    cur = idx.el.get(cur)?.parent_id
  }
  return null
}

export const KIND_LABEL = {
  action_def: 'action def', action: 'action', control_node: 'control', start: 'start', done: 'done',
  unresolved: 'unresolved', part_def: 'part def', part: 'part', item_def: 'item def', item: 'item',
  port_def: 'port def', port_usage: 'port', attribute_def: 'attribute def', attribute: 'attribute',
  package: 'package', state_def: 'state def', state: 'state', requirement_def: 'requirement def',
  requirement: 'requirement', connection_def: 'connection def', connection: 'connection',
}
export const kindLabel = (e) => (e.kind === 'control_node' ? e.control_type || 'control' : KIND_LABEL[e.kind] || e.kind)
