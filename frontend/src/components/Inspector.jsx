import { useMemo } from 'react'
import { Badge, SourceLink } from './ui.jsx'
import { elLabel, endpointLabel, elementFlows, indexModel, kindLabel, portConnections, STEP_KINDS } from '../lib/model.js'
import { useApp } from '../ctx.js'

const Section = ({ title, children }) => (
  <div className="border-t border-line px-4 py-3">
    <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-mute">{title}</div>
    {children}
  </div>
)
const Link = ({ onClick, children, title }) => (
  <button type="button" onClick={onClick} title={title} className="text-left text-accent underline-offset-2 hover:underline">{children}</button>
)

/** Details of one model element. `mode` decides the cross-navigation button (data <-> diagram). */
export function ElementDetails({ model, id, mode, onSelect }) {
  const idx = useMemo(() => indexModel(model), [model])
  const { showInDiagram, showInData, showInSankey } = useApp()
  const e = idx.el.get(id)
  if (!e) return null
  const isStep = STEP_KINDS.has(e.kind)
  const f = elementFlows(model, id)
  const ports = e.ports.map((p) => idx.port.get(p)).filter(Boolean)
  const steps = e.children.map((c) => idx.el.get(c)).filter((c) => c && STEP_KINDS.has(c.kind) && !c.implicit)

  return (
    <div className="text-[13px]" data-testid="element-details">
      <div className="px-4 py-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="break-words text-[15px] font-semibold">{e.name || '(anonymous)'}</div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <Badge tone={e.unresolved ? 'red' : e.kind === 'control_node' ? 'amber' : 'blue'}>{kindLabel(e)}</Badge>
              {e.implicit && <Badge title="Implicit feature of the standard-library Actions::Action">implicit</Badge>}
              {e.unresolved && <Badge tone="red">unresolved</Badge>}
              <SourceLink src={e.source} />
            </div>
          </div>
        </div>
        <div className="mt-2 break-all font-mono text-[11px] text-ink-mute" title="Qualified name (stable id)">{e.id}</div>
        {e.parent_id && (
          <div className="mt-1 text-ink-soft">in <Link onClick={() => onSelect?.({ type: 'element', id: e.parent_id })}>{elLabel(idx, e.parent_id)}</Link></div>
        )}
        {e.doc && <p className="mt-2 whitespace-pre-wrap text-ink-soft">{e.doc}</p>}
        {[...e.typed_by, ...e.specializes].length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[...e.typed_by, ...e.specializes].map((t, i) => (
              <Badge key={i} tone={t.status === 'unresolved' ? 'red' : t.status === 'standard_library' ? 'gray' : 'teal'} title={`${t.relation} · ${t.status}`}>
                {t.relation === 'typing' ? ':' : ':>'} {t.text}
              </Badge>
            ))}
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {mode === 'data' && isStep && <button type="button" className="btn btn-sm btn-primary" onClick={() => showInDiagram({ type: 'element', id })}>Show in diagram</button>}
          {mode === 'data' && e.kind === 'action' && <button type="button" className="btn btn-sm" data-testid="show-in-sankey" onClick={() => showInSankey({ type: 'element', id })}>Show in Sankey</button>}
          {mode !== 'data' && <button type="button" className="btn btn-sm" onClick={() => showInData({ type: 'element', id })}>Show in data view</button>}
          {mode === 'sankey' && isStep && <button type="button" className="btn btn-sm" onClick={() => showInDiagram({ type: 'element', id })}>Show in diagram</button>}
        </div>
      </div>

      {ports.length > 0 && (
        <Section title={`Inputs & outputs (${ports.length})`}>
          <ul className="space-y-2">
            {ports.map((p) => {
              const conns = portConnections(model, idx, p)
              return (
                <li key={p.id}>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={p.direction === 'in' ? 'green' : p.direction === 'out' ? 'blue' : 'gray'}>{p.direction}</Badge>
                    <span className="font-medium">{p.name}</span>
                    {p.item_type && <span className="text-ink-mute">: {p.item_type.text}</span>}
                    {conns.length === 0 && <Badge tone="amber" title="No flow in this file uses this port">unconnected</Badge>}
                  </div>
                  {conns.map((c) => (
                    <div key={c.flow.id} className="ml-4 mt-0.5 flex items-center gap-1 text-[12px] text-ink-soft">
                      <span>{c.dir === 'out' ? '→' : '←'}</span>
                      <Link onClick={() => onSelect?.({ type: 'element', id: c.otherNode })}>{endpointLabel(idx, c.otherNode, c.otherPort)}</Link>
                      <Link title="Flow details" onClick={() => onSelect?.({ type: 'flow', id: c.flow.id })}><span className="text-ink-mute">({c.flow.name || 'flow'})</span></Link>
                    </div>
                  ))}
                </li>
              )
            })}
          </ul>
        </Section>
      )}

      {(f.controlIn.length > 0 || f.controlOut.length > 0) && (
        <Section title="Control flow">
          {[['from', f.controlIn, 'source_id'], ['to', f.controlOut, 'target_id']].map(([word, list, key]) => list.map((fl) => (
            <div key={fl.id} className="flex items-center gap-1.5 py-0.5">
              <span className="w-8 text-ink-mute">{word}</span>
              {fl[key] ? <Link onClick={() => onSelect?.({ type: 'element', id: fl[key] })}>{elLabel(idx, fl[key])}</Link> : <Badge tone="red">unresolved</Badge>}
              {fl.guard && <Badge tone="amber" title="guard">[{fl.guard}]</Badge>}
            </div>
          )))}
        </Section>
      )}

      {steps.length > 0 && (
        <Section title={`Nested steps (${steps.length})`}>
          <ul className="space-y-0.5">
            {steps.map((c) => <li key={c.id}><Link onClick={() => onSelect?.({ type: 'element', id: c.id })}>{c.name || c.id}</Link> <span className="text-ink-mute">· {kindLabel(c)}</span></li>)}
          </ul>
        </Section>
      )}
    </div>
  )
}

export function FlowDetails({ model, id, mode, onSelect }) {
  const idx = useMemo(() => indexModel(model), [model])
  const { showInDiagram, showInData, showInSankey } = useApp()
  const f = idx.flow.get(id)
  if (!f) return null
  return (
    <div className="text-[13px]" data-testid="flow-details">
      <div className="px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={f.kind === 'control' ? 'gray' : 'teal'}>{f.kind === 'control' ? 'control flow' : 'object flow'}</Badge>
          {!f.resolved && <Badge tone="red">unresolved</Badge>}
          <SourceLink src={f.source} />
        </div>
        <div className="mt-2 text-[15px] font-semibold">{f.name || (f.kind === 'control' ? 'succession' : 'flow')}</div>
        <div className="mt-2 space-y-1">
          <div><span className="inline-block w-10 text-ink-mute">from</span>{f.source_id ? <Link onClick={() => onSelect?.({ type: 'element', id: f.source_id })}>{endpointLabel(idx, f.source_id, f.source_port_id)}</Link> : <Badge tone="red">unresolved</Badge>}</div>
          <div><span className="inline-block w-10 text-ink-mute">to</span>{f.target_id ? <Link onClick={() => onSelect?.({ type: 'element', id: f.target_id })}>{endpointLabel(idx, f.target_id, f.target_port_id)}</Link> : <Badge tone="red">unresolved</Badge>}</div>
          {f.item_type && <div><span className="inline-block w-10 text-ink-mute">item</span>{f.item_type.text}</div>}
          {f.guard && <div><span className="inline-block w-10 text-ink-mute">guard</span><code>{f.guard}</code></div>}
          <div><span className="inline-block w-10 text-ink-mute">form</span>{f.form}</div>
          <div className="break-all"><span className="inline-block w-10 text-ink-mute">in</span><span className="font-mono text-[11px]">{f.scope_id}</span></div>
        </div>
        {f.problems.length > 0 && <ul className="mt-2 list-disc pl-5 text-bad">{f.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>}
        {f.source?.snippet && <pre className="mt-3 overflow-x-auto rounded border border-line bg-canvas p-2 font-mono text-[11.5px]">{f.source.snippet}</pre>}
        <div className="mt-3 flex flex-wrap gap-2">
          {mode === 'data' && <button type="button" className="btn btn-sm btn-primary" onClick={() => showInDiagram({ type: 'flow', id })}>Show in diagram</button>}
          {mode === 'data' && f.kind === 'object' && <button type="button" className="btn btn-sm" data-testid="show-in-sankey" onClick={() => showInSankey({ type: 'flow', id })}>Show in Sankey</button>}
          {mode !== 'data' && <button type="button" className="btn btn-sm" onClick={() => showInData({ type: 'flow', id })}>Show in data view</button>}
          {mode === 'sankey' && <button type="button" className="btn btn-sm" onClick={() => showInDiagram({ type: 'flow', id })}>Show in diagram</button>}
        </div>
      </div>
    </div>
  )
}
