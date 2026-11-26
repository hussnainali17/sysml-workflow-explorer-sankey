import { useEffect, useRef } from 'react'

/** Read-only view of the uploaded file with the extracted statement highlighted. */
export default function SourceDrawer({ open, filename, text, loading, error, range, onClose }) {
  const hl = useRef(null)
  useEffect(() => { if (open && text) hl.current?.scrollIntoView({ block: 'center' }) }, [open, text, range])
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose()
    if (open) window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [open, onClose])
  if (!open) return null
  const lines = (text || '').split('\n')
  return (
    <div className="fixed inset-y-0 right-0 z-50 flex w-[min(560px,92vw)] flex-col border-l border-line bg-white shadow-2xl" role="dialog" aria-label="Source file" data-testid="source-drawer">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold">{filename}</div>
          <div className="text-[11px] text-ink-mute">Read-only · the uploaded file is never modified{range ? ` · lines ${range.start_line}${range.end_line !== range.start_line ? '–' + range.end_line : ''}` : ''}</div>
        </div>
        <button type="button" className="btn btn-sm" onClick={onClose}>Close</button>
      </div>
      <div className="flex-1 overflow-auto bg-[#fbfcfd] py-2 font-mono text-[12px] leading-[1.55]">
        {loading && <div className="p-4 text-ink-mute">Loading…</div>}
        {error && <div className="p-4 text-bad">{error}</div>}
        {lines.map((ln, i) => {
          const n = i + 1
          const on = range && n >= range.start_line && n <= range.end_line
          return (
            <div key={n} ref={on && n === range.start_line ? hl : null} className={`flex ${on ? 'bg-[#fff3c4]' : ''}`}>
              <span className="w-12 shrink-0 select-none pr-3 text-right text-ink-mute">{n}</span>
              <span className="whitespace-pre pr-4">{ln || ' '}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
