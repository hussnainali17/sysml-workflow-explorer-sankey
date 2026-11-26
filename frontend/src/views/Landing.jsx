import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { Badge } from '../components/ui.jsx'

const PHASES = [
  { id: 'uploading', label: 'Uploading file' },
  { id: 'parsing', label: 'Parsing & extracting model' },
  { id: 'rendering', label: 'Building views' },
]

export default function Landing({ onLoaded, error: initialError }) {
  const [phase, setPhase] = useState(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState(initialError || null)
  const [drag, setDrag] = useState(false)
  const [recent, setRecent] = useState([])
  const input = useRef(null)
  const busy = !!phase

  const refresh = useCallback(() => api.listModels().then(setRecent).catch(() => setRecent([])), [])
  useEffect(() => { refresh() }, [refresh])

  const run = async (file) => {
    setError(null)
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.sysml')) {
      setError({ message: `“${file.name}” is not a .sysml file. Please choose a single .sysml file.`, code: 'invalid_extension' })
      return
    }
    setPhase('uploading'); setProgress(0)
    try {
      const model = await api.uploadModel(file, { onPhase: setPhase, onProgress: setProgress })
      setPhase('rendering')
      await onLoaded(model)
    } catch (e) {
      setError(e)
    } finally { setPhase(null) }
  }

  const open = async (m) => {
    setError(null)
    try { setPhase('rendering'); await onLoaded(await api.getModel(m.model_id)) } catch (e) { setError(e) } finally { setPhase(null) }
  }
  const remove = async (m) => {
    if (!window.confirm(`Remove “${m.filename}” and its saved layout from this server?`)) return
    try { await api.deleteModel(m.model_id); refresh() } catch (e) { setError(e) }
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-5 py-12">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Explore a SysML v2 model</h1>
        <p className="mt-1.5 max-w-xl text-[14px] text-ink-soft">
          Upload one <code className="rounded bg-white px-1 py-px font-mono text-[12.5px] border border-line">.sysml</code> file. The backend parses it, extracts actions, hierarchy, inputs/outputs and
          control/object flows, and you can explore them as readable data or as an interactive diagram you can rearrange and save.
        </p>
      </div>

      <div
        onDragOver={(e) => { e.preventDefault(); if (!busy) setDrag(true) }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); if (busy) return; if (e.dataTransfer.files.length > 1) { setError({ message: 'Please upload a single .sysml file at a time.' }); return } run(e.dataTransfer.files[0]) }}
        className={`card flex flex-col items-center gap-3 border-2 border-dashed px-6 py-12 text-center transition-colors ${drag ? 'border-accent bg-accent-soft' : 'border-[#c3ced9]'}`}
        data-testid="dropzone"
      >
        {!busy ? (
          <>
            <div className="text-[15px] font-medium">Drop a .sysml file here</div>
            <div className="flex gap-2">
              <button type="button" className="btn btn-primary" onClick={() => input.current?.click()}>Choose file…</button>
            </div>
            <input ref={input} data-testid="file-input" type="file" accept=".sysml" className="hidden" onChange={(e) => { run(e.target.files[0]); e.target.value = '' }} />
            <div className="text-[12px] text-ink-mute">Single file only · UTF-8 text · max 5 MB</div>
          </>
        ) : (
          <ol className="w-full max-w-sm space-y-2 text-left" aria-live="polite" data-testid="progress">
            {PHASES.map((p) => {
              const order = PHASES.findIndex((x) => x.id === phase)
              const mine = PHASES.indexOf(p)
              const state = mine < order ? 'done' : mine === order ? 'active' : 'todo'
              return (
                <li key={p.id} className="flex items-center gap-2.5 text-[13.5px]">
                  <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${state === 'done' ? 'bg-ok text-white' : state === 'active' ? 'border-2 border-accent' : 'border border-line text-ink-mute'}`}>
                    {state === 'done' ? '✓' : state === 'active' ? <span className="h-2 w-2 animate-pulse rounded-full bg-accent" /> : mine + 1}
                  </span>
                  <span className={state === 'todo' ? 'text-ink-mute' : 'font-medium'}>{p.label}{p.id === 'uploading' && state === 'active' ? ` ${Math.round(progress * 100)}%` : ''}</span>
                </li>
              )
            })}
          </ol>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-[#f0bdb8] bg-[#fdf3f2] px-4 py-3 text-[13px]" data-testid="upload-error">
          <div className="font-semibold text-bad">{error.message || 'Something went wrong.'}</div>
          {error.diagnostics?.length > 0 && (
            <ul className="mt-2 max-h-48 space-y-0.5 overflow-auto font-mono text-[12px] text-ink-soft">
              {error.diagnostics.slice(0, 12).map((d, i) => <li key={i}>{d.line ? `line ${d.line}:${d.column} — ` : ''}{d.message}</li>)}
            </ul>
          )}
        </div>
      )}

      {recent.length > 0 && (
        <div className="card">
          <div className="border-b border-line px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-ink-mute">Previously uploaded</div>
          <ul>
            {recent.slice(0, 8).map((m) => (
              <li key={m.model_id} className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-0">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13.5px] font-medium">{m.filename}</div>
                  <div className="text-[12px] text-ink-mute">{new Date(m.created_at).toLocaleString()} · {m.actions} actions · {m.control_flows} control · {m.object_flows} object flows</div>
                </div>
                {m.has_layout && <Badge tone="green">layout saved</Badge>}
                {m.unresolved > 0 && <Badge tone="red">{m.unresolved} unresolved</Badge>}
                <button type="button" className="btn btn-sm" onClick={() => open(m)} disabled={busy}>Open</button>
                <button type="button" className="btn btn-sm" onClick={() => remove(m)} aria-label={`Remove ${m.filename}`}>Remove</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
