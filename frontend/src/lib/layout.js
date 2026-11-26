// Saved-layout helpers. A layout is presentation data only (positions, sizes, viewport, preferences);
// it never changes the SysML model and is stored separately by the backend.

// Sankey preferences are FLAT primitives with a `sankey_` prefix (never nested objects): the Diagram view compares
// preferences with a flat `a[k] === b[k]` check, so anything else would show a permanent "Unsaved changes" there.
export const SANKEY_PREFIX = 'sankey_'
export const SANKEY_DEFAULTS = { sankey_show_labels: true, sankey_node_padding: 22 }

export const DEFAULT_PREFS = {
  show_control_flows: true,
  show_object_flows: true,
  show_flow_labels: true,
  show_minimap: true,
  snap_to_grid: false,
  layout_direction: 'LR',
  ...SANKEY_DEFAULTS,
  sankey_scope: null, // last scope shown in the Sankey view
}

/** Each view reads and writes only its own preference keys, so saving one view never overwrites the other's. */
export const diagramPrefs = (p) => Object.fromEntries(Object.entries({ ...DEFAULT_PREFS, ...(p || {}) }).filter(([k]) => !k.startsWith(SANKEY_PREFIX)))
export const sankeyPrefs = (p) => Object.fromEntries(Object.keys(SANKEY_DEFAULTS).map((k) => [k, p?.[k] ?? SANKEY_DEFAULTS[k]]))

/** Sankey positions live under their own scope key so they never collide with the Diagram view's. */
export const sankeyKey = (scopeId) => `sankey:${scopeId}`

const near = (a, b) => Math.abs(a - b) < 1

/** Apply saved positions/sizes to freshly built nodes. Unknown nodes keep their automatic position. */
export function applyScopeLayout(nodes, scopeLayout) {
  const saved = scopeLayout?.nodes || {}
  let matched = 0
  const out = nodes.map((n) => {
    const s = saved[n.id]
    if (!s) return n
    matched++
    const next = { ...n, position: { x: s.x, y: s.y } }
    if (s.width && s.height && n.type === 'action') {
      next.width = s.width
      next.height = s.height
    }
    return next
  })
  return { nodes: out, matched, total: nodes.length }
}

/** Positions of all nodes; size only when the user resized away from the default. */
export function extractScopeLayout(nodes) {
  const out = {}
  for (const n of nodes) {
    const w = n.width ?? n.measured?.width
    const h = n.height ?? n.measured?.height
    const entry = { x: Math.round(n.position.x), y: Math.round(n.position.y) }
    if (n.type === 'action' && w && h && (!near(w, n.data.w) || !near(h, n.data.h))) {
      entry.width = Math.round(w)
      entry.height = Math.round(h)
    }
    out[n.id] = entry
  }
  return out
}

export function positionsEqual(a, b) {
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  return ka.every((k) => b[k] && a[k].x === b[k].x && a[k].y === b[k].y && a[k].width === b[k].width && a[k].height === b[k].height)
}
