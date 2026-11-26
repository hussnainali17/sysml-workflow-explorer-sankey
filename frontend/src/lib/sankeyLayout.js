// Pure geometry for the Sankey view. d3-sankey only COMPUTES coordinates here; React renders the SVG.
// The layout lives in a fixed virtual canvas (not the window size) so that saved node positions mean
// the same thing on every screen; the view fits/zooms that canvas into whatever space is available.
import { sankey as d3sankey, sankeyLinkHorizontal } from 'd3-sankey'

export const NODE_W = 14
export const MARGIN = 24
export const MIN_NODE_H = 14
export const MIN_ZOOM = 0.2
export const MAX_ZOOM = 4

export const linkPath = sankeyLinkHorizontal()
export const clamp = (v, a, b) => Math.min(Math.max(v, a), b)

export function canvasSize(nodeCount) {
  return { W: 1100, H: Math.max(560, nodeCount * 34) }
}

/**
 * graph: output of buildSankeyGraph. positions: manual overrides { [nodeId]: {x, y} } (top-left of the bar).
 * Feedback links are kept out of d3 (it throws on cycles) and returned separately with node references.
 * Nodes/links are copies: callers may keep `graph` untouched and call this on every change.
 */
export function layoutSankey(graph, { padding = 22, positions = {} } = {}) {
  const { W, H } = canvasSize(graph.nodes.length)
  const sk = d3sankey().nodeId((d) => d.id).nodeWidth(NODE_W).nodePadding(padding)
    .extent([[MARGIN, MARGIN], [W - MARGIN, H - MARGIN]])
  const g = sk({
    nodes: graph.nodes.map((n) => ({ ...n })),
    links: graph.links.filter((l) => !l.feedback).map((l) => ({ ...l })),
  })

  // Isolated / tiny nodes stay visible.
  for (const n of g.nodes) if (!(n.y1 - n.y0 >= MIN_NODE_H)) n.y1 = n.y0 + MIN_NODE_H

  // Manual positions (X and Y), clamped to the canvas; then re-route the ribbons live.
  for (const n of g.nodes) {
    const p = positions[n.id]
    if (!p) continue
    const h = n.y1 - n.y0
    n.x0 = clamp(p.x, 0, W - NODE_W)
    n.x1 = n.x0 + NODE_W
    n.y0 = clamp(p.y, 0, Math.max(0, H - h))
    n.y1 = n.y0 + h
  }
  sk.update(g)

  const byId = new Map(g.nodes.map((n) => [n.id, n]))
  const feedback = graph.links.filter((l) => l.feedback).map((l) => ({ ...l, source: byId.get(l.source), target: byId.get(l.target) }))
  return { nodes: g.nodes, links: g.links, feedback, W, H }
}

/** Dashed arc for a feedback link: leaves the source's right edge, loops above, enters the target's left edge. */
export function feedbackPath(l) {
  const s = l.source, t = l.target
  const sx = s.x1, sy = (s.y0 + s.y1) / 2
  const tx = t.x0, ty = (t.y0 + t.y1) / 2
  const lift = Math.max(70, Math.abs(sx - tx) * 0.25) + Math.abs(sy - ty) * 0.1
  const top = Math.min(s.y0, t.y0, sy, ty) - lift
  return `M${sx},${sy} C${sx + 70},${top} ${tx - 70},${top} ${tx},${ty}`
}

export function fitTransform(W, H, size, pad = 24) {
  const k = clamp(Math.min((size.w - pad * 2) / W, (size.h - pad * 2) / H), MIN_ZOOM, 1.5)
  return { k, x: (size.w - W * k) / 2, y: (size.h - H * k) / 2 }
}

/** Zoom by `factor` keeping the point (px, py) of the viewport fixed. */
export function zoomAt(view, factor, px, py) {
  const k = clamp(view.k * factor, MIN_ZOOM, MAX_ZOOM)
  const r = k / view.k
  return { k, x: px - (px - view.x) * r, y: py - (py - view.y) * r }
}

/** Which links / nodes are connected to the active element (for hover + selection highlighting). */
export function connectedSet(layout, active) {
  const links = new Set(), nodes = new Set()
  if (!active) return { links, nodes, any: false }
  const all = [...layout.links, ...layout.feedback]
  if (active.kind === 'node') {
    nodes.add(active.id)
    for (const l of all) if (l.source.id === active.id || l.target.id === active.id) { links.add(l.id); nodes.add(l.source.id); nodes.add(l.target.id) }
  } else {
    const l = all.find((x) => x.id === active.id)
    if (l) { links.add(l.id); nodes.add(l.source.id); nodes.add(l.target.id) }
  }
  return { links, nodes, any: true }
}
