import { useMemo, useState } from 'react'
import { useApp } from '../ctx.js'

const TONES = {
  gray: 'bg-[#eef1f5] text-ink-soft border-line',
  blue: 'bg-accent-soft text-accent-dark border-[#c4dbf1]',
  green: 'bg-[#e6f4ec] text-ok border-[#bfe0cd]',
  amber: 'bg-[#fbf1da] text-warn border-[#ecd596]',
  red: 'bg-[#fbe7e5] text-bad border-[#f0bdb8]',
  teal: 'bg-[#e1f3f1] text-[#12685f] border-[#b5dcd7]',
}

export function Badge({ tone = 'gray', children, title, className = '' }) {
  return (
    <span title={title} className={`inline-flex items-center whitespace-nowrap rounded border px-1.5 py-px text-[11px] font-medium ${TONES[tone]} ${className}`}>
      {children}
    </span>
  )
}

export function SearchBox({ value, onChange, placeholder = 'Search…', className = '' }) {
  return (
    <input
      type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}
      className={`h-8 w-64 rounded-md border border-line bg-white px-2.5 text-[13px] placeholder:text-ink-mute ${className}`}
    />
  )
}

export function Select({ value, onChange, options, label }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="h-8 rounded-md border border-line bg-white px-2 text-[13px]">
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  )
}

export function Empty({ title, children }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 px-6 py-14 text-center">
      <div className="text-[14px] font-semibold text-ink-soft">{title}</div>
      {children && <div className="max-w-md text-[13px] text-ink-mute">{children}</div>}
    </div>
  )
}

export function Stat({ label, value, tone }) {
  const color = tone === 'bad' ? 'text-bad' : tone === 'ok' ? 'text-ok' : 'text-ink'
  return (
    <div className="card px-4 py-3">
      <div className={`text-2xl font-semibold tabular-nums ${color}`}>{value}</div>
      <div className="mt-0.5 text-[12px] text-ink-mute">{label}</div>
    </div>
  )
}

/** "L82" link: opens the source viewer at the statement the item was extracted from. */
export function SourceLink({ src }) {
  const { openSource } = useApp()
  if (!src) return <span className="text-ink-mute">—</span>
  const label = src.start_line === src.end_line ? `L${src.start_line}` : `L${src.start_line}–${src.end_line}`
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); openSource(src) }} title="View in source"
      className="rounded px-1 font-mono text-[12px] text-accent underline-offset-2 hover:underline">
      {label}
    </button>
  )
}

/** Generic sortable table. columns: {key, header, render(row), sort(row)?, width?} */
export function DataTable({ columns, rows, rowKey, onRowClick, selectedKey, empty }) {
  const [sort, setSort] = useState(null)
  const sorted = useMemo(() => {
    if (!sort) return rows
    const col = columns.find((c) => c.key === sort.key)
    if (!col?.sort) return rows
    const dir = sort.dir === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
      const x = col.sort(a), y = col.sort(b)
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * dir
    })
  }, [rows, sort, columns])
  if (!rows.length) return empty || <Empty title="Nothing to show" />
  return (
    <table className="w-full border-collapse text-[13px]">
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.key} className="th" style={{ width: c.width }} aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
              {c.sort ? (
                <button type="button" className="inline-flex items-center gap-1 uppercase tracking-wide"
                  onClick={() => setSort((s) => (s?.key === c.key ? (s.dir === 'asc' ? { key: c.key, dir: 'desc' } : null) : { key: c.key, dir: 'asc' }))}>
                  {c.header}<span className="text-[9px]">{sort?.key === c.key ? (sort.dir === 'asc' ? '▲' : '▼') : ''}</span>
                </button>
              ) : c.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sorted.map((r) => {
          const k = rowKey(r)
          const sel = selectedKey === k
          return (
            <tr key={k} data-key={k} onClick={onRowClick ? () => onRowClick(r) : undefined}
              className={`${onRowClick ? 'cursor-pointer' : ''} ${sel ? 'bg-accent-soft' : 'hover:bg-[#f7f9fb]'}`}>
              {columns.map((c) => <td key={c.key} className="td">{c.render(r)}</td>)}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div role="tablist" className="flex shrink-0 gap-0.5 overflow-x-auto border-b border-line bg-white px-3">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} type="button" onClick={() => onChange(t.id)}
          className={`-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-[13px] font-medium ${value === t.id ? 'border-accent text-accent' : 'border-transparent text-ink-soft hover:text-ink'}`}>
          {t.label}
          {t.count != null && <Badge tone={t.tone || 'gray'}>{t.count}</Badge>}
        </button>
      ))}
    </div>
  )
}
