import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { buildSankeyGraph } from './sankey.js'
import { layoutSankey, feedbackPath, fitTransform, zoomAt, connectedSet, linkPath, NODE_W, MIN_NODE_H } from './sankeyLayout.js'
import { sankeyKey, diagramPrefs, sankeyPrefs, DEFAULT_PREFS } from './layout.js'

const load = (n) => JSON.parse(readFileSync(new URL(`./__fixtures__/${n}.model.json`, import.meta.url)))
const ops = load('opscon')
const ROOT = 'Inspect_aircraftAutomatically'
const graph = buildSankeyGraph(ops, ROOT)

describe('layoutSankey', () => {
  const L = layoutSankey(graph)
  it('lays out every node inside the canvas with positive size, in left-to-right columns', () => {
    expect(L.nodes).toHaveLength(16)
    for (const n of L.nodes) {
      expect(n.x0).toBeGreaterThanOrEqual(0); expect(n.x1).toBeLessThanOrEqual(L.W)
      expect(n.y0).toBeGreaterThanOrEqual(0); expect(n.y1).toBeLessThanOrEqual(L.H)
      expect(n.x1 - n.x0).toBe(NODE_W)
      expect(n.y1 - n.y0).toBeGreaterThanOrEqual(MIN_NODE_H)
    }
    for (const l of L.links) expect(l.source.x1).toBeLessThanOrEqual(l.target.x0)
    expect(new Set(L.nodes.map((n) => Math.round(n.x0))).size).toBeGreaterThan(2)
  })
  it('ribbon width is proportional to the flow count (2 flows = exactly 2x one flow)', () => {
    const widths = L.links.map((l) => l.width)
    expect(Math.max(...widths) / Math.min(...widths)).toBeCloseTo(2, 6)
    expect(L.links.filter((l) => l.width === Math.max(...widths))).toHaveLength(1)
  })
  it('manual positions move only that node, clamp to the canvas, and re-route only its ribbons', () => {
    const id = L.nodes.find((n) => n.id.endsWith('::flyAutomatically')).id
    const moved = layoutSankey(graph, { positions: { [id]: { x: L.nodes.find((n) => n.id === id).x0, y: 5000 } } })
    const n = moved.nodes.find((x) => x.id === id)
    expect(n.y1).toBeLessThanOrEqual(moved.H)
    expect(n.y0).toBeGreaterThan(L.nodes.find((x) => x.id === id).y0)
    const d = (l) => linkPath(l)
    const changed = moved.links.filter((l, i) => d(l) !== d(L.links[i])).map((l) => l.id)
    const touching = L.links.filter((l) => l.source.id === id || l.target.id === id).map((l) => l.id)
    for (const t of touching) expect(changed).toContain(t)
    // nodes other than the moved one keep their geometry
    for (const o of moved.nodes) if (o.id !== id) { const b = L.nodes.find((x) => x.id === o.id); expect([o.x0, o.y0]).toEqual([b.x0, b.y0]) }
    // X is draggable as well
    const xm = layoutSankey(graph, { positions: { [id]: { x: -50, y: 100 } } }).nodes.find((x) => x.id === id)
    expect(xm.x0).toBe(0)
  })
  it('isolated nodes keep a visible height', () => {
    const lone = { nodes: [...graph.nodes, { id: 'lonely', label: 'lonely', kind: 'action', boundary: null }], links: graph.links }
    const n = layoutSankey(lone).nodes.find((x) => x.id === 'lonely')
    expect(n.y1 - n.y0).toBeGreaterThanOrEqual(MIN_NODE_H)
  })
  it('feedback links are returned with node references and a drawable path', () => {
    const g2 = structuredClone(graph)
    g2.links.push({ id: 'fb', source: g2.nodes[5].id, target: g2.nodes[0].id, value: 1, flowIds: ['x'], flows: [], items: [], unresolved: false, feedback: true })
    const L2 = layoutSankey(g2)
    expect(L2.feedback).toHaveLength(1)
    expect(L2.feedback[0].source.id).toBe(g2.nodes[5].id)
    expect(feedbackPath(L2.feedback[0])).toMatch(/^M[\d.\-]+,[\d.\-]+ C/)
  })
})

describe('view helpers', () => {
  it('fitTransform centres the canvas and zoomAt keeps the cursor point fixed', () => {
    const f = fitTransform(1100, 560, { w: 1000, h: 600 })
    expect(f.k).toBeGreaterThan(0.2)
    expect(f.x + 1100 * f.k / 2).toBeCloseTo(500, 6)
    const v = { k: 1, x: 10, y: 20 }
    const z = zoomAt(v, 2, 300, 200)
    expect((300 - z.x) / z.k).toBeCloseTo((300 - v.x) / v.k, 6)
    expect(zoomAt(v, 1e6, 0, 0).k).toBe(4)
  })
  it('connectedSet: hovering a node highlights its ribbons only', () => {
    const L = layoutSankey(graph)
    const id = L.nodes.find((n) => n.id.endsWith('::flyAutomatically')).id
    const c = connectedSet(L, { kind: 'node', id })
    expect(c.links.size).toBe(L.links.filter((l) => l.source.id === id || l.target.id === id).length)
    expect(connectedSet(L, null).any).toBe(false)
  })
})

describe('layout preferences', () => {
  it('sankey keys are flat primitives, namespaced, and invisible to the diagram view', () => {
    expect(sankeyKey('A::b')).toBe('sankey:A::b')
    for (const [k, v] of Object.entries(DEFAULT_PREFS)) if (k.startsWith('sankey_')) expect(['string', 'number', 'boolean'].includes(typeof v) || v === null, k).toBe(true)
    expect(Object.keys(diagramPrefs({ sankey_show_labels: false, show_minimap: false })).some((k) => k.startsWith('sankey_'))).toBe(false)
    expect(diagramPrefs({ show_minimap: false }).show_minimap).toBe(false)
    expect(sankeyPrefs({ sankey_show_labels: false })).toEqual({ sankey_show_labels: false, sankey_node_padding: 22 })
  })
})
