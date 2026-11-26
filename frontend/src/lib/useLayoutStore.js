import { useCallback, useRef, useState } from 'react'
import { api } from './api.js'

/**
 * Saved-layout state shared by the Diagram and Sankey views (lifted into App).
 * A save merges ONLY the caller's scope + preference keys into the latest layout on the server, and saves are
 * queued, so saving in one view can never wipe the other view's positions (the old per-view copy could).
 */
export function useLayoutStore() {
  const [layout, setLayoutState] = useState(null)
  const ref = useRef(null)
  const queue = useRef(Promise.resolve())

  const reset = useCallback((l) => { ref.current = l || null; setLayoutState(l || null) }, [])

  /** key: scope key ("<scopeId>" for the diagram, "sankey:<scopeId>" for the Sankey). base: layout to seed from when nothing is saved yet. */
  const save = useCallback((modelId, { key, scopeLayout, prefs, activeScope, base }) => {
    const run = async () => {
      let latest
      try { latest = (await api.getLayout(modelId)).exact } catch { latest = ref.current }
      const seed = latest || base || { version: 1, scopes: {}, preferences: {} }
      const body = {
        version: 1,
        active_scope: activeScope !== undefined ? activeScope : seed.active_scope ?? null,
        preferences: { ...(seed.preferences || {}), ...prefs },
        scopes: { ...(seed.scopes || {}), [key]: scopeLayout },
      }
      const res = await api.saveLayout(modelId, body)
      reset(res)
      return res
    }
    const p = queue.current.then(run, run)
    queue.current = p.catch(() => {})
    return p
  }, [reset])

  return { layout, reset, save }
}
