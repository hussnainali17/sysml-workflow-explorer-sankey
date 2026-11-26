import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { buildScopeGraph, autoLayout, defaultScope, listScopes, BOUNDARY_PREFIX } from './graph.js'
import { applyScopeLayout, extractScopeLayout, positionsEqual } from './layout.js'

const load = (n) => JSON.parse(readFileSync(new URL(`./__fixtures__/${n}.model.json`, import.meta.url)))
const ops = load('opscon')
const nested = load('nested')
const ROOT = 'Inspect_aircraftAutomatically'

describe('OpsCon graph', () => {
  const scope = defaultScope(ops)
  const g = buildScopeGraph(ops, scope)

  it('picks the behaviour container as default scope', () => expect(scope).toBe(ROOT))

  it('has one node per step and one edge per flow', () => {
    expect(g.nodes).toHaveLength(21) // 16 actions + fork2, fork3, merge1 + start + done
    expect(g.edges.filter((e) => e.data.kind === 'control')).toHaveLength(10)
    expect(g.edges.filter((e) => e.data.kind === 'object')).toHaveLength(19)
    expect(g.skipped).toHaveLength(0)
  })

  it('every edge connects existing nodes and existing handles', () => {
    const byId = new Map(g.nodes.map((n) => [n.id, n]))
    for (const e of g.edges) {
      const s = byId.get(e.source), t = byId.get(e.target)
      expect(s && t, e.id).toBeTruthy()
      if (e.sourceHandle.startsWith('out:')) expect(s.data.right.some((p) => `out:${p.id}` === e.sourceHandle)).toBe(true)
      if (e.targetHandle.startsWith('in:')) expect(t.data.left.some((p) => `in:${p.id}` === e.targetHandle)).toBe(true)
      // port-level attachment is used for every object flow in this model
      if (e.data.kind === 'object') { expect(e.sourceHandle).not.toBe('obj-out'); expect(e.targetHandle).not.toBe('obj-in') }
    }
  })

  it('control and object edges are visually distinct', () => {
    const c = g.edges.find((e) => e.data.kind === 'control'), o = g.edges.find((e) => e.data.kind === 'object')
    expect(c.style.strokeDasharray).toBeTruthy()
    expect(o.style.strokeDasharray).toBeFalsy()
    expect(o.style.strokeWidth).toBeGreaterThan(c.style.strokeWidth)
  })

  it('auto layout is layered left-to-right and gives every node a distinct position', () => {
    const laid = autoLayout(g.nodes, g.edges)
    const x = (id) => laid.find((n) => n.id === `${ROOT}::${id}`).position.x
    expect(x('start')).toBeLessThan(x('fork2'))
    expect(x('fork2')).toBeLessThan(x('selectMission'))
    expect(x('selectMission')).toBeLessThan(x('ExecuteMission'))
    expect(x('flyAutomatically')).toBeLessThan(x('monitorMissionProgress'))
    expect(new Set(laid.map((n) => `${n.position.x},${n.position.y}`)).size).toBe(laid.length)
    // no overlapping boxes
    for (const a of laid) for (const b of laid) {
      if (a.id >= b.id) continue
      const overlap = a.position.x < b.position.x + b.width && b.position.x < a.position.x + a.width &&
        a.position.y < b.position.y + b.height && b.position.y < a.position.y + a.height
      expect(overlap, `${a.id} overlaps ${b.id}`).toBe(false)
    }
  })

  it('layout round-trip: moving a node changes only that node and survives save/restore', () => {
    const laid = autoLayout(g.nodes, g.edges)
    const base = extractScopeLayout(laid)
    const moved = laid.map((n) => (n.id === `${ROOT}::selectMission` ? { ...n, position: { x: 1234, y: 567 } } : n))
    const saved = extractScopeLayout(moved)
    expect(positionsEqual(base, saved)).toBe(false)
    const diff = Object.keys(saved).filter((k) => saved[k].x !== base[k].x || saved[k].y !== base[k].y)
    expect(diff).toEqual([`${ROOT}::selectMission`])
    const restored = applyScopeLayout(g.nodes, { nodes: JSON.parse(JSON.stringify(saved)) })
    expect(restored.matched).toBe(21)
    expect(extractScopeLayout(restored.nodes)).toEqual(saved)
    // edges are derived from the model, not from the layout -> still identical
    expect(buildScopeGraph(ops, scope).edges.map((e) => [e.id, e.source, e.target])).toEqual(g.edges.map((e) => [e.id, e.source, e.target]))
  })

  it('size is only persisted when customised', () => {
    const laid = autoLayout(g.nodes, g.edges)
    expect(Object.values(extractScopeLayout(laid)).some((v) => 'width' in v)).toBe(false)
    const resized = laid.map((n) => (n.id === `${ROOT}::flyAutomatically` ? { ...n, width: 400, height: 300 } : n))
    expect(extractScopeLayout(resized)[`${ROOT}::flyAutomatically`]).toMatchObject({ width: 400, height: 300 })
  })

  it('partial saved layout (file edited): unknown nodes keep automatic positions', () => {
    const laid = autoLayout(g.nodes, g.edges)
    const r = applyScopeLayout(laid, { nodes: { [`${ROOT}::selectMission`]: { x: 5, y: 6 }, 'gone::node': { x: 1, y: 1 } } })
    expect(r.matched).toBe(1)
    expect(r.nodes.find((n) => n.id === `${ROOT}::selectMission`).position).toEqual({ x: 5, y: 6 })
  })
})

describe('nested / unresolved / boundary', () => {
  const scopes = listScopes(nested)
  it('lists containers with steps; busiest first', () => {
    expect(scopes[0].id).toBe('P::Sys')
    expect(scopes.map((s) => s.id)).toContain('P::Sys::c')
  })
  const g = buildScopeGraph(nested, 'P::Sys')
  const byId = new Map(g.nodes.map((n) => [n.id, n]))

  it('inherited ports from the typing definition are exposed on the usage', () => {
    const s = byId.get('P::Sys::s')
    expect(s.data.right.map((p) => p.name)).toEqual(['reading'])
    const e = g.edges.find((x) => x.id === 'P::Sys::f1')
    expect(e.sourceHandle).toBe('out:P::Sense.reading')
  })
  it('endpoints on the scope itself map to input/output boundary nodes', () => {
    const bin = byId.get(BOUNDARY_PREFIX + 'in:P::Sys'), bout = byId.get(BOUNDARY_PREFIX + 'out:P::Sys')
    expect(bin && bout).toBeTruthy()
    expect(bin.data.right.map((p) => p.name)).toEqual(['cmd']) // scope input acts as a source
    expect(bin.data.left).toEqual([])
    expect(bout.data.left.map((p) => p.name)).toEqual(['res']) // scope output acts as a sink
    expect(bout.data.right).toEqual([])
    const f2 = g.edges.find((x) => x.id === 'P::Sys::f2')
    expect(f2.source).toBe(bin.id)
    expect(f2.sourceHandle).toBe('out:P::Sys.cmd')
    const f3 = g.edges.find((x) => x.id === 'P::Sys::f3')
    expect(f3.target).toBe(bout.id)
    expect(f3.targetHandle).toBe('in:P::Sys.res')
  })
  it('deep endpoints are lifted to the direct child and flagged', () => {
    const e = g.edges.find((x) => x.id === 'P::Sys::f3')
    expect(e.source).toBe('P::Sys::c')
    expect(e.data.lifted).toBe(true)
  })
  it('unresolved references render as flagged placeholder nodes and dashed red edges', () => {
    const ph = g.nodes.filter((n) => n.data.unresolved)
    expect(ph.map((n) => n.data.label).sort()).toEqual(['ghost.y', 'missing'])
    const e = g.edges.find((x) => x.id === 'P::Sys::f4')
    expect(e.data.unresolved).toBe(true)
    expect(e.style.stroke).toBe('#b4322a')
  })
  it('nested badge counts child steps', () => expect(byId.get('P::Sys::c').data.nested).toBe(1))
})
