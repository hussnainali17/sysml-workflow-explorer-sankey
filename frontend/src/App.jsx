import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from './lib/api.js'
import { AppCtx } from './ctx.js'
import { listScopes } from './lib/graph.js'
import { indexModel, scopeForElement } from './lib/model.js'
import Landing from './views/Landing.jsx'
import DataView from './views/DataView.jsx'
import DiagramView from './views/DiagramView.jsx'
import SankeyView from './views/SankeyView.jsx'
import { useLayoutStore } from './lib/useLayoutStore.js'
import SourceDrawer from './components/SourceDrawer.jsx'
import { Badge } from './components/ui.jsx'

const parseHash = () => {
  const m = window.location.hash.match(/^#\/m\/([0-9a-f]{32})(?:\/(data|diagram|sankey))?/)
  return m ? { id: m[1], view: m[2] || 'data' } : null
}

export default function App() {
  const [model, setModel] = useState(null)
  const [similarLayout, setSimilarLayout] = useState(null) // layout saved for an earlier version of this file
  const layoutStore = useLayoutStore() // saved layout shared by the Diagram and Sankey views
  const [view, setView] = useState('data')
  const [booting, setBooting] = useState(() => !!parseHash())
  const [bootError, setBootError] = useState(null)
  const [diagFocus, setDiagFocus] = useState(null)
  const [sankeyFocus, setSankeyFocus] = useState(null)
  const [dataFocus, setDataFocus] = useState(null)
  const [toastMsg, setToastMsg] = useState(null)
  const [src, setSrc] = useState({ open: false, text: null, loading: false, error: null, range: null })
  const nonce = useRef(0)
  const toastTimer = useRef(null)

  const toast = useCallback((text, tone = 'ok') => {
    setToastMsg({ text, tone })
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToastMsg(null), 3500)
  }, [])

  const load = useCallback(async (m, nextView = 'data') => {
    let info = { exact: null, similar: null }
    try { info = await api.getLayout(m.model_id) } catch { /* layout is optional: fall back to automatic */ }
    layoutStore.reset(info.exact); setSimilarLayout(info.similar || null)
    setModel(m); setView(nextView); setDiagFocus(null); setSankeyFocus(null); setDataFocus(null)
    setSrc({ open: false, text: null, loading: false, error: null, range: null })
    window.location.hash = `#/m/${m.model_id}/${nextView}`
  }, [layoutStore.reset]) // eslint-disable-line react-hooks/exhaustive-deps

  // restore from URL (page refresh / shared link on the same server)
  useEffect(() => {
    const h = parseHash()
    if (!h) return
    api.getModel(h.id).then((m) => load(m, h.view)).catch((e) => { setBootError(e); window.location.hash = '' }).finally(() => setBooting(false))
  }, [load])

  const goView = (v) => { setView(v); if (model) window.location.hash = `#/m/${model.model_id}/${v}` }
  const newFile = () => { setModel(null); layoutStore.reset(null); setSimilarLayout(null); window.location.hash = '' }

  const scopes = useMemo(() => (model ? listScopes(model) : []), [model])

  const ctx = useMemo(() => ({
    openSource: async (range) => {
      setSrc((s) => ({ ...s, open: true, range, loading: s.text == null, error: null }))
      if (src.text == null && model) {
        try { const text = await api.getSource(model.model_id); setSrc((s) => ({ ...s, text, loading: false })) }
        catch (e) { setSrc((s) => ({ ...s, loading: false, error: e.message })) }
      }
    },
    showInDiagram: (target, forcedScope) => {
      if (!model) return
      const idx = indexModel(model)
      const scopeId = forcedScope || (target.type === 'flow' ? idx.flow.get(target.id)?.scope_id : scopeForElement(model, scopes, target.id))
      setDiagFocus({ target, scopeId, nonce: ++nonce.current })
      goView('diagram')
    },
    showInSankey: (target, forcedScope) => {
      if (!model) return
      const idx = indexModel(model)
      const scopeId = forcedScope || (target?.type === 'flow' ? idx.flow.get(target.id)?.scope_id : scopeForElement(model, scopes, target?.id))
      setSankeyFocus({ target, scopeId, nonce: ++nonce.current })
      goView('sankey')
    },
    showInData: (target) => { setDataFocus({ target, nonce: ++nonce.current }); goView('data') },
    drill: (elementId) => ctx.showInDiagram(null, elementId),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [model, scopes, src.text])

  if (!model) {
    return (
      <Shell>
        <div className="h-full overflow-auto">
          {booting ? <div className="p-16 text-center text-ink-mute">Loading model…</div> : <Landing onLoaded={(m) => load(m)} error={bootError} />}
        </div>
      </Shell>
    )
  }

  const filename = model.source_file.filename
  return (
    <AppCtx.Provider value={ctx}>
      <Shell
        right={
          <>
            <div className="hidden items-center gap-2 md:flex" data-testid="file-chip">
              <span className="max-w-[240px] truncate text-[13px] font-medium" title={filename}>{filename}</span>
              {model.status === 'partial' && <Badge tone="red">partial</Badge>}
              {model.stats.unresolved > 0 && <Badge tone="red">{model.stats.unresolved} unresolved</Badge>}
            </div>
            <div role="group" aria-label="View" className="flex overflow-hidden rounded-md border border-line">
              {[['data', 'Data view'], ['diagram', 'Diagram'], ['sankey', 'Sankey']].map(([id, label]) => (
                <button key={id} type="button" data-testid={`view-${id}`} aria-pressed={view === id} onClick={() => goView(id)}
                  className={`px-3.5 py-1.5 text-[13px] font-medium ${view === id ? 'bg-accent text-white' : 'bg-white text-ink-soft hover:bg-canvas'}`}>{label}</button>
              ))}
            </div>
            <button type="button" className="btn btn-sm" onClick={() => ctx.openSource({ start_line: 1, end_line: 1 })}>Source</button>
            <button type="button" className="btn btn-sm" onClick={newFile} data-testid="new-file">New file</button>
          </>
        }
      >
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <div className={`absolute inset-0 overflow-hidden bg-white ${view === 'data' ? 'z-10' : 'pane-hidden'}`} aria-hidden={view !== 'data'} inert={view !== 'data' ? '' : undefined} data-testid="pane-data">
            <DataView model={model} focus={dataFocus} onFocusHandled={(n) => setDataFocus((f) => (f?.nonce === n ? null : f))} />
          </div>
          <div className={`absolute inset-0 overflow-hidden bg-canvas ${view === 'diagram' ? 'z-10' : 'pane-hidden'}`} aria-hidden={view !== 'diagram'} inert={view !== 'diagram' ? '' : undefined} data-testid="pane-diagram">
            <DiagramView
              key={model.model_id} model={model} layout={layoutStore.layout} saveLayout={layoutStore.save} similarLayout={similarLayout}
              focus={diagFocus} toast={toast}
              onFocusHandled={(n, ok) => { setDiagFocus((f) => (f?.nonce === n ? null : f)); if (ok === false) toast('That element is not drawn in this diagram.', 'warn') }}
            />
          </div>
          <div className={`absolute inset-0 overflow-hidden bg-canvas ${view === 'sankey' ? 'z-10' : 'pane-hidden'}`} aria-hidden={view !== 'sankey'} inert={view !== 'sankey' ? '' : undefined} data-testid="pane-sankey">
            <SankeyView
              key={model.model_id} model={model} layout={layoutStore.layout} saveLayout={layoutStore.save}
              focus={sankeyFocus} toast={toast}
              onFocusHandled={(n, ok) => { setSankeyFocus((f) => (f?.nonce === n ? null : f)); if (ok === false) toast('That element is not drawn in the Sankey view.', 'warn') }}
            />
          </div>
        </div>
        <SourceDrawer open={src.open} filename={filename} text={src.text} loading={src.loading} error={src.error} range={src.range} onClose={() => setSrc((s) => ({ ...s, open: false }))} />
        {toastMsg && (
          <div role="status" data-testid="toast" className={`fixed left-1/2 top-16 z-[60] -translate-x-1/2 rounded-md px-4 py-2 text-[13px] font-medium text-white shadow-lg ${toastMsg.tone === 'ok' ? 'bg-ok' : toastMsg.tone === 'bad' ? 'bg-bad' : 'bg-warn'}`}>
            {toastMsg.text}
          </div>
        )}
      </Shell>
    </AppCtx.Provider>
  )
}

function Shell({ children, right }) {
  return (
    <div className="flex h-full flex-col">
      <header className="relative z-30 flex h-12 shrink-0 items-center gap-4 border-b border-line bg-white px-4">
        <div className="flex items-center gap-2">
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><rect x="1" y="3" width="8" height="6" rx="1.5" fill="#0b5cad" /><rect x="13" y="13" width="8" height="6" rx="1.5" fill="#0b5cad" /><path d="M9 6h4a3 3 0 0 1 3 3v4" fill="none" stroke="#2b3745" strokeWidth="1.6" strokeDasharray="3 2" /></svg>
          <span className="text-[14px] font-semibold tracking-tight">SysML Workflow Explorer</span>
        </div>
        <div className="ml-auto flex min-w-0 items-center gap-3">{right}</div>
      </header>
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</main>
    </div>
  )
}
