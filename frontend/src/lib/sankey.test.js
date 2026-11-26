import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { sankey } from 'd3-sankey'
import { buildSankeyGraph, findFeedbackLinks, flowWeight } from './sankey.js'
import { buildScopeGraph, defaultScope, listScopes, BOUNDARY_PREFIX } from './graph.js'

const load = (n) => JSON.parse(readFileSync(new URL(`./__fixtures__/${n}.model.json`, import.meta.url)))
const ops = load('opscon')
const nested = load('nested')
const example = load('example_action')
const ROOT = 'Inspect_aircraftAutomatically'
const tail = (id) => id.split('::').pop()

describe('OpsCon sankey graph', () => {
  const scope = defaultScope(ops)
  const s = buildSankeyGraph(ops, scope)

  it('has exactly the 16 actions and no control / terminal nodes', () => {
    expect(s.nodes).toHaveLength(16)
    expect(s.nodes.every((n) => n.kind === 'action')).toBe(true)
    const names = s.nodes.map((n) => tail(n.id))
    for (const bad of ['start', 'done', 'fork2', 'fork3', 'merge1']) expect(names).not.toContain(bad)
    // ids are the diagram's node ids
    const diagramIds = new Set(buildScopeGraph(ops, scope).nodes.map((n) => n.id))
    for (const n of s.nodes) expect(diagramIds.has(n.id)).toBe(true)
  })

  it('counts every object flow once: 19 flows in 18 links, exactly one link of value 2', () => {
    expect(s.links.reduce((a, l) => a + l.value, 0)).toBe(19)
    expect(s.links).toHaveLength(18)
    const twos = s.links.filter((l) => l.value === 2)
    expect(twos).toHaveLength(1)
    expect(tail(twos[0].source)).toBe('environmentalConditions')
    expect(tail(twos[0].target)).toBe('flyAutomatically')
    expect(twos[0].flowIds.map(tail).sort()).toEqual(['flow2', 'flow5'])
    expect(twos[0].items.sort()).toEqual(['air', 'darg_lift'])
    expect(s.links.filter((l) => l.value === 1)).toHaveLength(17)
  })

  it('every flow appears in exactly one link (no loss, no duplicates)', () => {
    const ids = s.links.flatMap((l) => l.flowIds)
    const objectFlows = ops.flows.filter((f) => f.kind === 'object').map((f) => f.id)
    expect([...ids].sort()).toEqual([...objectFlows].sort())
    for (const l of s.links) expect(l.flows).toHaveLength(l.flowIds.length)
  })

  it('every link endpoint exists in nodes; no unresolved flow becomes a ribbon', () => {
    const ids = new Set(s.nodes.map((n) => n.id))
    const byId = new Map(ops.flows.map((f) => [f.id, f]))
    for (const l of s.links) {
      expect(ids.has(l.source) && ids.has(l.target), l.id).toBe(true)
      expect(l.unresolved).toBe(false)
      for (const fid of l.flowIds) expect(byId.get(fid).resolved).toBe(true)
    }
  })

  it('has no cycle, no notices, and lays out with d3-sankey without throwing', () => {
    expect(s.links.some((l) => l.feedback)).toBe(false)
    expect(s.notices).toEqual([])
    const g = sankey().nodeId((d) => d.id).nodeWidth(14).nodePadding(22).extent([[10, 10], [990, 590]])({
      nodes: s.nodes.map((n) => ({ ...n })), links: s.links.map((l) => ({ ...l })),
    })
    expect(g.nodes.every((n) => Number.isFinite(n.x0) && Number.isFinite(n.y0))).toBe(true)
    // ribbon width is proportional to the number of flows: the 2-flow ribbon is exactly twice a 1-flow ribbon
    const w2 = g.links.find((l) => l.value === 2).width
    const w1 = g.links.find((l) => l.value === 1).width
    expect(w2 / w1).toBeCloseTo(2, 6)
  })

  it('is deterministic', () => {
    expect(buildSankeyGraph(ops, scope)).toEqual(s)
  })
})

describe('cycles', () => {
  const addFlow = (model, id, from, to) => {
    const m = structuredClone(model)
    m.flows.push({
      id: `${ROOT}::${id}`, kind: 'object', name: id, scope_id: ROOT, source_id: `${ROOT}::${from}`, target_id: `${ROOT}::${to}`,
      source_port_id: null, target_port_id: null, item_type: null, guard: null, form: 'explicit', resolved: true, problems: [],
    })
    return m
  }

  it('a back-edge does not throw, is flagged feedback, and is reported', () => {
    // selectMission -> ExecuteMission -> flyAutomatically  ... and now flyAutomatically -> selectMission closes a loop
    const m = addFlow(ops, 'loop1', 'flyAutomatically', 'selectMission')
    const s = buildSankeyGraph(m, ROOT)
    expect(s.links.reduce((a, l) => a + l.value, 0)).toBe(20)
    const fb = s.links.filter((l) => l.feedback)
    expect(fb).toHaveLength(1)
    const n = s.notices.find((x) => x.id === 'feedback')
    expect(n.count).toBe(1)
    expect(n.text).toMatch(/1 feedback flow drawn dashed/)
    // the remaining links are acyclic: d3-sankey accepts them
    const forward = s.links.filter((l) => !l.feedback)
    expect(() => sankey().nodeId((d) => d.id)({ nodes: s.nodes.map((x) => ({ ...x })), links: forward.map((l) => ({ ...l })) })).not.toThrow()
    // and d3-sankey really would have thrown on the full set (this is why the DFS exists)
    expect(() => sankey().nodeId((d) => d.id)({ nodes: s.nodes.map((x) => ({ ...x })), links: s.links.map((l) => ({ ...l })) })).toThrow(/circular/)
  })

  it('self-loops and two-node loops are feedback', () => {
    const m = addFlow(addFlow(ops, 'self', 'displaceAir', 'displaceAir'), 'back', 'displaceAir', 'flyAutomatically')
    const s = buildSankeyGraph(m, ROOT)
    expect(s.links.filter((l) => l.feedback).length).toBeGreaterThanOrEqual(2)
    expect(s.notices.find((x) => x.id === 'feedback').count).toBeGreaterThanOrEqual(2)
    expect(() => sankey().nodeId((d) => d.id)({ nodes: s.nodes.map((x) => ({ ...x })), links: s.links.filter((l) => !l.feedback).map((l) => ({ ...l })) })).not.toThrow()
  })

  it('findFeedbackLinks: DAG has none; triangle has exactly one', () => {
    const L = (id, source, target) => ({ id, source, target })
    expect(findFeedbackLinks(['a', 'b', 'c'], [L('1', 'a', 'b'), L('2', 'b', 'c'), L('3', 'a', 'c')]).size).toBe(0)
    expect([...findFeedbackLinks(['a', 'b', 'c'], [L('1', 'a', 'b'), L('2', 'b', 'c'), L('3', 'c', 'a')])]).toEqual(['3'])
  })
})

describe('unresolved / unrenderable flows', () => {
  it('an unresolved flow is not drawn as a ribbon and is counted in a notice', () => {
    const m = structuredClone(ops)
    const f = m.flows.find((x) => x.id.endsWith('::flow1'))
    f.resolved = false
    const s = buildSankeyGraph(m, ROOT)
    expect(s.links.reduce((a, l) => a + l.value, 0)).toBe(18)
    expect(s.links.flatMap((l) => l.flowIds)).not.toContain(f.id)
    expect(s.notices.find((x) => x.id === 'not-drawn').count).toBe(1)
  })

  it('a flow with a missing endpoint is skipped and reported', () => {
    const m = structuredClone(ops)
    m.flows.find((x) => x.id.endsWith('::flow3')).target_id = null
    const s = buildSankeyGraph(m, ROOT)
    expect(s.links.reduce((a, l) => a + l.value, 0)).toBe(18)
    expect(s.notices.find((x) => x.id === 'skipped').count).toBe(1)
  })

  it('flowWeight: numeric value if present, otherwise 1', () => {
    expect(flowWeight({})).toBe(1)
    expect(flowWeight({ value: 'x' })).toBe(1)
    expect(flowWeight({ value: 0 })).toBe(1)
    expect(flowWeight({ value: 2.5 })).toBe(2.5)
  })
})

describe('nested fixture (lifted endpoints + boundary nodes)', () => {
  const scopes = listScopes(nested)
  it('builds for every scope, ids match the diagram, and counts agree with the diagram graph', () => {
    expect(scopes.length).toBeGreaterThan(0)
    for (const sc of scopes) {
      const g = buildScopeGraph(nested, sc.id)
      const s = buildSankeyGraph(nested, sc.id)
      const diagramIds = new Set(g.nodes.map((n) => n.id))
      for (const n of s.nodes) expect(diagramIds.has(n.id), n.id).toBe(true)
      const objectEdges = g.edges.filter((e) => e.data.kind === 'object' && !e.data.unresolved)
      expect(s.links.reduce((a, l) => a + l.value, 0)).toBe(objectEdges.length)
      const ids = new Set(s.nodes.map((n) => n.id))
      for (const l of s.links) expect(ids.has(l.source) && ids.has(l.target)).toBe(true)
    }
  })

  it('includes scope-boundary nodes only when a ribbon uses them', () => {
    const sc = scopes[0].id
    const s = buildSankeyGraph(nested, sc)
    const boundary = s.nodes.filter((n) => n.boundary)
    expect(boundary.map((b) => b.boundary).sort()).toEqual(['in', 'out'])
    for (const b of boundary) {
      expect(b.id.startsWith(BOUNDARY_PREFIX)).toBe(true)
      expect(s.links.some((l) => l.source === b.id || l.target === b.id)).toBe(true)
    }
  })

  it('lifted flows keep their original endpoint labels', () => {
    const sc = scopes[0].id
    const s = buildSankeyGraph(nested, sc)
    const lifted = s.links.flatMap((l) => l.flows).filter((f) => f.lifted)
    expect(lifted.length).toBeGreaterThan(0)
    for (const f of lifted) { expect(f.from).toBeTruthy(); expect(f.to).toBeTruthy() }
  })
})

describe('model with no object flows (Example_Action)', () => {
  it('has actions but no ribbons', () => {
    const sc = defaultScope(example)
    const s = buildSankeyGraph(example, sc)
    expect(s.links).toHaveLength(0)
    expect(s.nodes.every((n) => n.kind === 'action' && !n.boundary)).toBe(true)
    expect(s.nodes.map((n) => tail(n.id)).sort()).toEqual(['computeControl', 'driveSurfaces', 'handleFault', 'readSensors'])
  })
})

describe('unknown scope', () => {
  it('returns an empty graph instead of throwing', () => {
    expect(buildSankeyGraph(ops, 'nope')).toEqual({ nodes: [], links: [], notices: [] })
  })
})
