import { Children, useEffect, useMemo, useState } from 'react'
import { Badge, DataTable, Empty, SearchBox, Select, SourceLink, Stat, Tabs } from '../components/ui.jsx'
import { ElementDetails, FlowDetails } from '../components/Inspector.jsx'
import { elLabel, endpointLabel, elementFlows, indexModel, kindLabel, portConnections, STEP_KINDS, tail } from '../lib/model.js'

const has = (q, ...vals) => !q || vals.some((v) => String(v ?? '').toLowerCase().includes(q.toLowerCase()))
const statusTone = (s) => (s === 'resolved' ? 'green' : s === 'standard_library' ? 'gray' : 'red')

/** Table on the left, details panel on the right. */
function Split({ children, detail }) {
  // First child is the toolbar (<Bar>); it stays fixed while only the content below it scrolls.
  // (Previously the toolbar and the table header were both `sticky top-0`, so the header hid under the toolbar.)
  const [bar, ...body] = Children.toArray(children)
  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {bar}
        <div className="min-h-0 flex-1 overflow-auto">{body}</div>
      </div>
      {detail && <aside className="w-[340px] shrink-0 overflow-y-auto border-l border-line bg-white">{detail}</aside>}
    </div>
  )
}
const Bar = ({ children }) => <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-white px-4 py-2.5">{children}</div>

// ---------------------------------------------------------------- Overview
function Overview({ model, goto }) {
  const s = model.stats
  const p = model.parser
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-5">

      {model.status === 'partial' && (
        <div className="rounded-lg border border-[#f0bdb8] bg-[#fdf3f2] px-4 py-3 text-[13px] text-bad" data-testid="partial-warning">
          <b>Partial extraction.</b> The file has {s.diagnostics.error} syntax error{s.diagnostics.error > 1 ? 's' : ''}; everything that could be parsed is shown, but parts of the model may be missing.{' '}
          <button className="underline" onClick={() => goto('diagnostics')}>See diagnostics</button>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Actions / functions" value={s.actions} />
        <Stat label="Control nodes (incl. start/done)" value={s.control_nodes} />
        <Stat label="Control flows" value={s.control_flows} />
        <Stat label="Object flows" value={s.object_flows} />
        <Stat label="Input ports" value={s.input_ports} />
        <Stat label="Output ports" value={s.output_ports} />
        <Stat label="Other relationships" value={s.other_relationships} />
        <Stat label="Unresolved" value={s.unresolved} tone={s.unresolved ? 'bad' : 'ok'} />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="card p-4">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-mute">Source file</div>
          <dl className="grid grid-cols-[110px_1fr] gap-y-1 text-[13px]">
            <dt className="text-ink-mute">Name</dt><dd className="font-medium">{model.source_file.filename}</dd>
            <dt className="text-ink-mute">Size</dt><dd>{(model.source_file.size_bytes / 1024).toFixed(1)} KB · {model.source_file.line_count} lines</dd>
            <dt className="text-ink-mute">SHA-256</dt><dd className="break-all font-mono text-[11px]">{model.source_file.sha256}</dd>
            <dt className="text-ink-mute">Extracted</dt><dd>{new Date(model.created_at).toLocaleString()}</dd>
          </dl>
        </div>
        <div className="card p-4">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-mute">Parser</div>
          <div className="flex items-center gap-2 text-[13px]">
            <span className="font-medium">{p.label}</span> <span className="text-ink-mute">v{p.version}</span>
          </div>
        </div>
      </div>
      <div className="card">
        <div className="border-b border-line px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-ink-mute">Diagrams available</div>
        {model.scopes.length === 0 ? <Empty title="No behaviour found">No action contains flows or successions.</Empty> : (
          <table className="w-full text-[13px]">
            <tbody>
              {model.scopes.map((sc) => (
                <tr key={sc.id}>
                  <td className="td font-medium">{sc.name}</td>
                  <td className="td"><Badge tone="blue">{kindLabel({ kind: sc.kind })}</Badge></td>
                  <td className="td text-ink-soft">{sc.step_count} steps</td>
                  <td className="td text-ink-soft">{sc.control_flow_count} control · {sc.object_flow_count} object flows</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Actions
function Actions({ model, idx, sel, setSel }) {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('all')
  const rows = useMemo(() => model.elements.filter((e) => {
    if (kind === 'all' ? !(e.kind === 'action' || e.kind === 'action_def' || e.kind === 'control_node' || e.kind === 'start' || e.kind === 'done') : false) return false
    if (kind === 'actions' && !(e.kind === 'action' || e.kind === 'action_def')) return false
    if (kind === 'control' && !(e.kind === 'control_node' || e.kind === 'start' || e.kind === 'done')) return false
    return has(q, e.name, e.id, e.doc, ...e.typed_by.map((t) => t.text))
  }), [model, kind, q])
  const cols = [
    { key: 'name', header: 'Name', sort: (e) => e.name || '', render: (e) => <span className="font-medium">{e.name || '—'}</span> },
    { key: 'kind', header: 'Kind', sort: (e) => kindLabel(e), render: (e) => <Badge tone={e.kind === 'control_node' ? 'amber' : e.kind === 'start' || e.kind === 'done' ? 'gray' : 'blue'}>{kindLabel(e)}</Badge> },
    { key: 'parent', header: 'Parent', sort: (e) => elLabel(idx, e.parent_id), render: (e) => <span className="text-ink-soft">{e.parent_id ? elLabel(idx, e.parent_id) : '—'}</span> },
    { key: 'in', header: 'In', width: 52, sort: (e) => e.ports.filter((p) => idx.port.get(p)?.direction !== 'out').length, render: (e) => e.ports.filter((p) => idx.port.get(p)?.direction !== 'out').length || <span className="text-ink-mute">0</span> },
    { key: 'out', header: 'Out', width: 52, sort: (e) => e.ports.filter((p) => idx.port.get(p)?.direction !== 'in').length, render: (e) => e.ports.filter((p) => idx.port.get(p)?.direction !== 'in').length || <span className="text-ink-mute">0</span> },
    { key: 'ctl', header: 'Control in/out', width: 110, render: (e) => { const f = elementFlows(model, e.id); return <span className="tabular-nums text-ink-soft">{f.controlIn.length} / {f.controlOut.length}</span> } },
    { key: 'nested', header: 'Nested', width: 70, sort: (e) => e.children.filter((c) => STEP_KINDS.has(idx.el.get(c)?.kind) && !idx.el.get(c).implicit).length, render: (e) => e.children.filter((c) => STEP_KINDS.has(idx.el.get(c)?.kind) && !idx.el.get(c).implicit).length || <span className="text-ink-mute">0</span> },
    { key: 'type', header: 'Typed by', render: (e) => e.typed_by.map((t) => t.text).join(', ') || <span className="text-ink-mute">—</span> },
    { key: 'src', header: 'Source', width: 80, render: (e) => <SourceLink src={e.source} /> },
  ]
  return (
    <Split detail={sel?.type === 'element' && <ElementDetails model={model} id={sel.id} mode="data" onSelect={setSel} />}>
      <Bar>
        <SearchBox value={q} onChange={setQ} placeholder="Search name, type, doc…" />
        <Select label="Kind filter" value={kind} onChange={setKind} options={[{ value: 'all', label: 'Actions & control nodes' }, { value: 'actions', label: 'Actions only' }, { value: 'control', label: 'Control nodes only' }]} />
        <span className="text-[12px] text-ink-mute">{rows.length} shown</span>
      </Bar>
      <DataTable columns={cols} rows={rows} rowKey={(e) => e.id} selectedKey={sel?.type === 'element' ? sel.id : null} onRowClick={(e) => setSel({ type: 'element', id: e.id })} empty={<Empty title="No matching actions" />} />
    </Split>
  )
}

// ---------------------------------------------------------------- Hierarchy
function Hierarchy({ model, idx, sel, setSel }) {
  const [q, setQ] = useState('')
  const [ports, setPorts] = useState(false)
  const [open, setOpen] = useState(() => new Set(model.elements.filter((e) => e.depth < 2 && e.children.length).map((e) => e.id)))
  const matches = useMemo(() => {
    if (!q) return null
    const set = new Set()
    for (const e of model.elements) {
      const hit = has(q, e.name, e.id) || e.ports.some((p) => has(q, idx.port.get(p)?.name))
      if (hit) { let cur = e; while (cur) { set.add(cur.id); cur = cur.parent_id ? idx.el.get(cur.parent_id) : null } }
    }
    return set
  }, [q, model, idx])

  const toggle = (id) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const renderNode = (id, depth) => {
    const e = idx.el.get(id)
    if (!e || (matches && !matches.has(id))) return null
    const kids = e.children.filter((c) => !matches || matches.has(c))
    const hasPorts = ports && e.ports.length > 0
    const expandable = kids.length > 0 || hasPorts
    const isOpen = matches ? true : open.has(id)
    const nin = e.ports.filter((p) => idx.port.get(p)?.direction !== 'out').length
    const nout = e.ports.filter((p) => idx.port.get(p)?.direction !== 'in').length
    return (
      <li key={id}>
        <div className={`flex items-center gap-1.5 rounded px-1 py-[3px] ${sel?.id === id ? 'bg-accent-soft' : 'hover:bg-[#f2f5f8]'}`} style={{ paddingLeft: depth * 18 + 4 }}>
          <button type="button" aria-label={isOpen ? 'Collapse' : 'Expand'} className={`h-5 w-5 text-[10px] text-ink-mute ${expandable ? '' : 'invisible'}`} onClick={() => toggle(id)}>{isOpen ? '▼' : '▶'}</button>
          <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setSel({ type: 'element', id })} data-testid={`tree-${id}`}>
            <Badge tone={e.unresolved ? 'red' : e.kind === 'control_node' ? 'amber' : e.kind.endsWith('_def') || e.kind === 'package' ? 'teal' : 'blue'}>{kindLabel(e)}</Badge>
            <span className={`truncate ${e.implicit ? 'italic text-ink-mute' : 'font-medium'}`}>{e.name || '(anonymous)'}</span>
            {(nin > 0 || nout > 0) && <span className="text-[11.5px] text-ink-mute">{nin} in · {nout} out</span>}
          </button>
        </div>
        {isOpen && (hasPorts || kids.length > 0) && (
          <ul>
            {hasPorts && e.ports.map((pid) => {
              const p = idx.port.get(pid)
              return (
                <li key={pid} className="flex items-center gap-1.5 py-[2px] text-[12.5px] text-ink-soft" style={{ paddingLeft: (depth + 1) * 18 + 30 }}>
                  <Badge tone={p.direction === 'in' ? 'green' : 'blue'}>{p.direction}</Badge>{p.name}{p.item_type && <span className="text-ink-mute">: {p.item_type.text}</span>}
                </li>
              )
            })}
            {kids.map((c) => renderNode(c, depth + 1))}
          </ul>
        )}
      </li>
    )
  }
  const expandAll = () => setOpen(new Set(model.elements.filter((e) => e.children.length).map((e) => e.id)))
  return (
    <Split detail={sel?.type === 'element' && <ElementDetails model={model} id={sel.id} mode="data" onSelect={setSel} />}>
      <Bar>
        <SearchBox value={q} onChange={setQ} placeholder="Filter hierarchy…" />
        <label className="inline-flex items-center gap-1.5 text-[13px]"><input type="checkbox" checked={ports} onChange={(e) => setPorts(e.target.checked)} className="accent-[#0b5cad]" /> Show inputs/outputs</label>
        <button type="button" className="btn btn-sm" onClick={expandAll}>Expand all</button>
        <button type="button" className="btn btn-sm" onClick={() => setOpen(new Set())}>Collapse all</button>
      </Bar>
      <ul className="p-3 text-[13px]" data-testid="hierarchy-tree">{model.roots.map((r) => renderNode(r, 0))}</ul>
    </Split>
  )
}

// ---------------------------------------------------------------- Inputs & outputs
function IO({ model, idx, sel, setSel }) {
  const [q, setQ] = useState('')
  const [dir, setDir] = useState('all')
  const [unconnected, setUnconnected] = useState(false)
  const rows = useMemo(() => model.ports.filter((p) => {
    if (dir !== 'all' && p.direction !== dir) return false
    if (unconnected && (p.flows_in.length || p.flows_out.length)) return false
    return has(q, p.name, elLabel(idx, p.owner_id), p.item_type?.text)
  }), [model, idx, q, dir, unconnected])
  const cols = [
    { key: 'owner', header: 'Action', sort: (p) => elLabel(idx, p.owner_id), render: (p) => <span className="font-medium">{elLabel(idx, p.owner_id)}</span> },
    { key: 'dir', header: 'Direction', width: 90, sort: (p) => p.direction, render: (p) => <Badge tone={p.direction === 'in' ? 'green' : p.direction === 'out' ? 'blue' : 'gray'}>{p.direction}</Badge> },
    { key: 'name', header: 'Port', sort: (p) => p.name, render: (p) => p.name },
    { key: 'type', header: 'Type', render: (p) => p.item_type ? <Badge tone={statusTone(p.item_type.status)}>{p.item_type.text}</Badge> : <span className="text-ink-mute" title="No type is declared in the source; none is guessed.">—</span> },
    { key: 'conn', header: 'Connected via', render: (p) => {
      const c = portConnections(model, idx, p)
      return c.length ? <div className="space-y-0.5">{c.map((x) => (
        <div key={x.flow.id} className="text-[12.5px]"><span className="text-ink-mute">{x.dir === 'out' ? '→' : '←'}</span> {endpointLabel(idx, x.otherNode, x.otherPort)} <span className="text-ink-mute">({x.flow.name || 'flow'})</span></div>
      ))}</div> : <Badge tone="amber">unconnected</Badge>
    } },
    { key: 'src', header: 'Source', width: 80, render: (p) => <SourceLink src={p.source} /> },
  ]
  return (
    <Split detail={sel?.type === 'element' && <ElementDetails model={model} id={sel.id} mode="data" onSelect={setSel} />}>
      <Bar>
        <SearchBox value={q} onChange={setQ} placeholder="Search port, action, type…" />
        <Select label="Direction" value={dir} onChange={setDir} options={[{ value: 'all', label: 'All directions' }, { value: 'in', label: 'Inputs' }, { value: 'out', label: 'Outputs' }]} />
        <label className="inline-flex items-center gap-1.5 text-[13px]"><input type="checkbox" checked={unconnected} onChange={(e) => setUnconnected(e.target.checked)} className="accent-[#0b5cad]" /> Unconnected only</label>
        <span className="text-[12px] text-ink-mute">{rows.length} of {model.ports.length}</span>
      </Bar>
      <DataTable columns={cols} rows={rows} rowKey={(p) => p.id} onRowClick={(p) => setSel({ type: 'element', id: p.owner_id })} selectedKey={sel?.type === 'element' ? model.ports.find((p) => p.owner_id === sel.id)?.id : null} empty={<Empty title="No ports match" />} />
    </Split>
  )
}

// ---------------------------------------------------------------- Flows
function Flows({ model, idx, sel, setSel, kind }) {
  const [q, setQ] = useState('')
  const [bad, setBad] = useState(false)
  const rows = useMemo(() => model.flows.filter((f) => f.kind === kind && (!bad || !f.resolved) &&
    has(q, f.name, f.guard, endpointLabel(idx, f.source_id, f.source_port_id), endpointLabel(idx, f.target_id, f.target_port_id), f.item_type?.text)), [model, idx, kind, q, bad])
  const ep = (f, side) => {
    const id = side === 's' ? f.source_id : f.target_id
    const port = side === 's' ? f.source_port_id : f.target_port_id
    return id ? <span>{endpointLabel(idx, id, port)}</span> : <Badge tone="red">unresolved</Badge>
  }
  const common = [
    { key: 'name', header: kind === 'control' ? 'Id' : 'Name', sort: (f) => f.name || f.id, render: (f) => <span className="font-medium">{f.name || tail(f.id)}</span> },
    { key: 'from', header: 'From', sort: (f) => endpointLabel(idx, f.source_id, f.source_port_id), render: (f) => ep(f, 's') },
    { key: 'to', header: 'To', sort: (f) => endpointLabel(idx, f.target_id, f.target_port_id), render: (f) => ep(f, 't') },
  ]
  const extra = kind === 'control'
    ? [{ key: 'guard', header: 'Guard', render: (f) => f.guard ? <code className="rounded bg-canvas px-1">{f.guard}</code> : <span className="text-ink-mute">—</span> },
      { key: 'form', header: 'Written as', render: (f) => <span className="text-ink-soft">{f.form}</span> }]
    : [{ key: 'item', header: 'Item type', render: (f) => f.item_type ? <Badge tone={statusTone(f.item_type.status)}>{f.item_type.text}</Badge> : <span className="text-ink-mute" title="Not declared in the source">—</span> }]
  const cols = [...common, ...extra,
    { key: 'scope', header: 'Declared in', sort: (f) => elLabel(idx, f.scope_id), render: (f) => <span className="text-ink-soft">{elLabel(idx, f.scope_id)}</span> },
    { key: 'st', header: 'Status', width: 90, render: (f) => <Badge tone={f.resolved ? 'green' : 'red'} title={f.problems.join('; ')}>{f.resolved ? 'resolved' : 'unresolved'}</Badge> },
    { key: 'src', header: 'Source', width: 80, render: (f) => <SourceLink src={f.source} /> },
  ]
  const selFlow = sel?.type === 'flow' && idx.flow.get(sel.id)?.kind === kind ? sel.id : null
  useEffect(() => { // bring the selected row into view when arriving from the diagram
    if (selFlow) document.querySelector(`[data-key="${CSS.escape(selFlow)}"]`)?.scrollIntoView({ block: 'center' })
  }, [selFlow])
  return (
    <Split detail={sel?.type === 'flow' && <FlowDetails model={model} id={sel.id} mode="data" onSelect={setSel} />}>
      <Bar>
        <SearchBox value={q} onChange={setQ} placeholder={kind === 'control' ? 'Search steps, guards…' : 'Search actions, ports, types…'} />
        <label className="inline-flex items-center gap-1.5 text-[13px]"><input type="checkbox" checked={bad} onChange={(e) => setBad(e.target.checked)} className="accent-[#0b5cad]" /> Unresolved only</label>
        <span className="text-[12px] text-ink-mute">{rows.length} {kind} flow{rows.length === 1 ? '' : 's'}</span>
      </Bar>
      <DataTable columns={cols} rows={rows} rowKey={(f) => f.id} selectedKey={selFlow} onRowClick={(f) => setSel({ type: 'flow', id: f.id })}
        empty={<Empty title={`No ${kind} flows`}>{kind === 'control' ? 'The model declares no successions (first … then …).' : 'The model declares no flows between actions.'}</Empty>} />
    </Split>
  )
}

// ---------------------------------------------------------------- Relationships / Unresolved / Diagnostics
function Relationships({ model, idx }) {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('all')
  const rows = model.relationships.filter((r) => (kind === 'all' || r.kind === kind) && has(q, r.source_text, r.target_text, r.source_id, r.target_id, r.kind))
  const kinds = [...new Set(model.relationships.map((r) => r.kind))]
  const cols = [
    { key: 'kind', header: 'Kind', width: 120, sort: (r) => r.kind, render: (r) => <Badge tone="teal">{r.kind}</Badge> },
    { key: 's', header: 'From', render: (r) => r.source_id ? elLabel(idx, r.source_id) : r.source_text || <span className="text-ink-mute">—</span> },
    { key: 't', header: 'To', render: (r) => <span>{r.target_id ? (idx.el.get(r.target_id) ? elLabel(idx, r.target_id) : tail(r.target_id)) : r.target_text}</span> },
    { key: 'st', header: 'Status', width: 140, render: (r) => <Badge tone={statusTone(r.status)} title={r.status === 'standard_library' ? 'Assumed to come from the SysML standard library (not verifiable from one file).' : ''}>{r.status.replace('_', ' ')}</Badge> },
    { key: 'src', header: 'Source', width: 80, render: (r) => <SourceLink src={r.source} /> },
  ]
  return (
    <Split>
      <Bar>
        <SearchBox value={q} onChange={setQ} />
        <Select label="Relationship kind" value={kind} onChange={setKind} options={[{ value: 'all', label: 'All kinds' }, ...kinds.map((k) => ({ value: k, label: k }))]} />
        <span className="text-[12px] text-ink-mute">Typing, specialization, imports, perform, connect, bind. Control and object flows have their own tabs.</span>
      </Bar>
      <DataTable columns={cols} rows={rows} rowKey={(r) => r.id} empty={<Empty title="No other relationships">This file declares no typing, imports, perform/connect/bind statements.</Empty>} />
    </Split>
  )
}

function Unresolved({ model, idx }) {
  const cols = [
    { key: 'cat', header: 'Category', width: 130, sort: (u) => u.category, render: (u) => <Badge tone="red">{u.category.replace('_', ' ')}</Badge> },
    { key: 'name', header: 'Name', sort: (u) => u.name, render: (u) => <code className="font-medium">{u.name}</code> },
    { key: 'msg', header: 'Why', render: (u) => <span className="text-ink-soft">{u.message}</span> },
    { key: 'from', header: 'Referenced from', render: (u) => u.referenced_from ? (idx.el.get(u.referenced_from) ? elLabel(idx, u.referenced_from) : tail(u.referenced_from)) : '—' },
    { key: 'src', header: 'Source', width: 80, render: (u) => <SourceLink src={u.source} /> },
  ]
  return (
    <Split>
      <Bar><span className="text-[13px] text-ink-soft">Names the model refers to that are not defined in this file. They are marked, never guessed. Standard-library names (Real, ScalarValues::…) are not listed.</span></Bar>
      <DataTable columns={cols} rows={model.unresolved} rowKey={(u) => u.id}
        empty={<Empty title="No unresolved dependencies">Every reference in this file resolved to something declared in the same file.</Empty>} />
    </Split>
  )
}

function Diagnostics({ model }) {
  const [sev, setSev] = useState('all')
  const rows = model.diagnostics.filter((d) => sev === 'all' || d.severity === sev)
  const cols = [
    { key: 'sev', header: 'Severity', width: 100, sort: (d) => d.severity, render: (d) => <Badge tone={d.severity === 'error' ? 'red' : d.severity === 'warning' ? 'amber' : 'gray'}>{d.severity}</Badge> },
    { key: 'msg', header: 'Message', render: (d) => d.message },
    { key: 'pos', header: 'Line:col', width: 90, render: (d) => d.line ? <span className="font-mono text-[12px]">{d.line}:{d.column}</span> : '—' },
    { key: 'code', header: 'Code', width: 150, render: (d) => <span className="text-ink-mute">{d.code || ''}</span> },
  ]
  return (
    <Split>
      <Bar><Select label="Severity" value={sev} onChange={setSev} options={[{ value: 'all', label: 'All' }, { value: 'error', label: 'Errors' }, { value: 'warning', label: 'Warnings' }, { value: 'info', label: 'Info' }]} /></Bar>
      <DataTable columns={cols} rows={rows} rowKey={(d) => `${d.line}:${d.column}:${d.message}`} empty={<Empty title="No diagnostics">Parsing produced no errors, warnings or notes.</Empty>} />
    </Split>
  )
}

// ---------------------------------------------------------------- shell
export default function DataView({ model, focus, onFocusHandled }) {
  const idx = useMemo(() => indexModel(model), [model])
  const [tab, setTab] = useState('overview')
  const [sel, setSel] = useState(null)

  // "Show in data view" from the diagram
  useEffect(() => {
    if (!focus) return
    const { target, nonce } = focus
    if (target.type === 'flow') {
      setTab(idx.flow.get(target.id)?.kind === 'control' ? 'control' : 'object')
    } else {
      const e = idx.el.get(target.id)
      setTab(e && ['action', 'action_def', 'control_node', 'start', 'done'].includes(e.kind) ? 'actions' : 'hierarchy')
    }
    setSel(target)
    onFocusHandled(nonce)
  }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps

  const s = model.stats
  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'actions', label: 'Actions', count: model.elements.filter((e) => e.kind === 'action' || e.kind === 'action_def').length },
    { id: 'hierarchy', label: 'Hierarchy' },
    { id: 'io', label: 'Inputs & outputs', count: s.ports },
    { id: 'control', label: 'Control flows', count: s.control_flows },
    { id: 'object', label: 'Object flows', count: s.object_flows },
    { id: 'relationships', label: 'Relationships', count: s.other_relationships },
    { id: 'unresolved', label: 'Unresolved', count: s.unresolved, tone: s.unresolved ? 'red' : 'green' },
    { id: 'diagnostics', label: 'Diagnostics', count: s.diagnostics.error + s.diagnostics.warning + s.diagnostics.info, tone: s.diagnostics.error ? 'red' : s.diagnostics.warning ? 'amber' : 'gray' },
  ]
  const common = { model, idx, sel, setSel }
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="data-view">
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <div className="min-h-0 flex-1 overflow-hidden bg-white">
        {tab === 'overview' && <div className="h-full overflow-auto bg-canvas"><Overview model={model} goto={setTab} /></div>}
        {tab === 'actions' && <Actions {...common} />}
        {tab === 'hierarchy' && <Hierarchy {...common} />}
        {tab === 'io' && <IO {...common} />}
        {tab === 'control' && <Flows {...common} kind="control" />}
        {tab === 'object' && <Flows {...common} kind="object" />}
        {tab === 'relationships' && <Relationships model={model} idx={idx} />}
        {tab === 'unresolved' && <Unresolved model={model} idx={idx} />}
        {tab === 'diagnostics' && <Diagnostics model={model} />}
      </div>
    </div>
  )
}
