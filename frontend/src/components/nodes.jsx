import { memo } from 'react'
import { Handle, Position, NodeResizer } from '@xyflow/react'
import { HEADER_H, ROW_H, ACTION_W } from '../lib/graph.js'
import { useApp } from '../ctx.js'

const portHandle = (connected, side) => ({
  background: connected ? '#2b3745' : '#fff',
  borderColor: connected ? '#fff' : '#8794a3',
  borderWidth: connected ? 1.5 : 2,
  [side === 'left' ? 'left' : 'right']: -5,
})
const ctlHandle = { background: '#2b3745', width: 10, height: 10, borderRadius: 2, borderColor: '#fff' }

export const ActionNode = memo(function ActionNode({ data, selected }) {
  const { drill } = useApp()
  const rows = Math.max(data.left.length, data.right.length)
  const boundary = data.boundary
  return (
    <div
      className={`relative h-full w-full overflow-visible rounded-md bg-white shadow-sm ${boundary ? 'border border-dashed border-[#8794a3]' : 'border border-[#c9d2dc]'}`}
      data-testid={`node-${data.elementId}`} data-label={data.label}
    >
      <NodeResizer isVisible={selected} minWidth={Math.round(ACTION_W * 0.75)} minHeight={data.h} lineStyle={{ borderColor: '#0b5cad' }} handleStyle={{ width: 8, height: 8, borderRadius: 2 }} />
      <div className={`absolute inset-x-0 top-0 rounded-t-md ${boundary ? 'bg-[#8794a3]' : 'bg-accent'}`} style={{ height: 3 }} />
      <div className="flex flex-col justify-center px-3.5 pt-[3px]" style={{ height: HEADER_H }}>
        <div className="flex items-center gap-1.5">
          <div className="truncate text-[13px] font-semibold leading-tight" title={data.label}>{data.label}</div>
          {data.nested > 0 && (
            <button type="button" title="Open nested actions as their own diagram" onClick={(e) => { e.stopPropagation(); drill(data.elementId) }}
              className="nodrag ml-auto shrink-0 rounded border border-line bg-canvas px-1 text-[10px] font-medium text-ink-soft hover:bg-accent-soft">
              ⊞ {data.nested}
            </button>
          )}
        </div>
        <div className="truncate text-[10.5px] text-ink-mute">{boundary ? `${boundary === 'in' ? 'inputs' : 'outputs'} of the enclosing action` : data.typedBy.length ? `action : ${data.typedBy.join(', ')}` : 'action'}</div>
      </div>
      <div className="border-t border-[#e6ebf0]" />
      <Handle id="ctl-in" type="target" position={Position.Left} style={{ ...ctlHandle, top: HEADER_H / 2 + 2, left: -5 }} title="control flow in" />
      <Handle id="ctl-out" type="source" position={Position.Right} style={{ ...ctlHandle, top: HEADER_H / 2 + 2, right: -5 }} title="control flow out" />
      <Handle id="obj-in" type="target" position={Position.Left} style={{ width: 6, height: 6, background: '#c5ccd5', top: HEADER_H - 2, left: -3, border: 0 }} />
      <Handle id="obj-out" type="source" position={Position.Right} style={{ width: 6, height: 6, background: '#c5ccd5', top: HEADER_H - 2, right: -3, border: 0 }} />
      {Array.from({ length: rows }).map((_, i) => {
        const l = data.left[i], r = data.right[i]
        const top = HEADER_H + i * ROW_H
        return (
          <div key={i} className="absolute inset-x-0 flex items-center justify-between text-[11.5px] text-ink-soft" style={{ top, height: ROW_H }}>
            <span className="truncate pl-3.5 pr-2" title={l ? `${l.name}${l.type ? ' : ' + l.type : ''} (${l.direction})` : undefined}>{l?.name}</span>
            <span className="truncate pl-2 pr-3.5 text-right" title={r ? `${r.name}${r.type ? ' : ' + r.type : ''} (${r.direction})` : undefined}>{r?.name}</span>
          </div>
        )
      })}
      {data.left.map((p, i) => (
        <Handle key={`in:${p.id}`} id={`in:${p.id}`} type="target" position={Position.Left} style={{ ...portHandle(p.connected, 'left'), top: HEADER_H + i * ROW_H + ROW_H / 2 }} />
      ))}
      {data.right.map((p, i) => (
        <Handle key={`out:${p.id}`} id={`out:${p.id}`} type="source" position={Position.Right} style={{ ...portHandle(p.connected, 'right'), top: HEADER_H + i * ROW_H + ROW_H / 2 }} />
      ))}
    </div>
  )
})

const Label = ({ children, sub }) => (
  <div className="pointer-events-none absolute left-1/2 top-full mt-1 -translate-x-1/2 whitespace-nowrap text-center text-[11px] font-medium leading-tight text-ink-soft">
    {children}{sub && <div className="text-[9.5px] font-normal text-ink-mute">{sub}</div>}
  </div>
)
const ctl = (id, type, pos) => <Handle id={id} type={type} position={pos} style={{ ...ctlHandle, top: '50%' }} />

/** fork / join = bar, merge / decision = diamond (UML/SysML activity notation). */
export const ControlNode = memo(function ControlNode({ data }) {
  const bar = data.controlType === 'fork' || data.controlType === 'join'
  return (
    <div className="relative h-full w-full" data-testid={`node-${data.elementId}`} data-label={data.label}>
      {bar
        ? <div className="h-full w-full rounded-sm bg-ink" />
        : <div className="absolute inset-[7px] rotate-45 border-2 border-ink bg-white" />}
      {ctl('ctl-in', 'target', Position.Left)}
      {ctl('ctl-out', 'source', Position.Right)}
      <Label sub={data.controlType}>{data.label}</Label>
    </div>
  )
})

export const TerminalNode = memo(function TerminalNode({ data }) {
  const start = data.kind === 'start'
  return (
    <div className="relative h-full w-full" data-testid={`node-${data.elementId}`} data-label={data.label}>
      {start
        ? <div className="h-full w-full rounded-full bg-ink" />
        : <div className="flex h-full w-full items-center justify-center rounded-full border-2 border-ink bg-white"><div className="h-[18px] w-[18px] rounded-full bg-ink" /></div>}
      {ctl('ctl-in', 'target', Position.Left)}
      {ctl('ctl-out', 'source', Position.Right)}
      <Label sub={data.implicit ? 'implicit' : undefined}>{data.label}</Label>
    </div>
  )
})

/** A reference that could not be resolved: shown, flagged, never silently dropped or invented. */
export const UnresolvedNode = memo(function UnresolvedNode({ data }) {
  return (
    <div className="relative h-full w-full rounded-md border-2 border-dashed border-bad bg-[#fdf3f2] px-3 py-2" data-testid={`node-${data.elementId}`} data-label={data.label}
      title="This name is referenced in the model but not defined in the uploaded file.">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-bad">Unresolved</div>
      <div className="truncate text-[13px] font-semibold text-ink">{data.label}</div>
      <Handle id="ctl-in" type="target" position={Position.Left} style={{ ...ctlHandle, top: 16 }} />
      <Handle id="ctl-out" type="source" position={Position.Right} style={{ ...ctlHandle, top: 16 }} />
      <Handle id="obj-in" type="target" position={Position.Left} style={{ width: 8, height: 8, background: '#b4322a', top: 42 }} />
      <Handle id="obj-out" type="source" position={Position.Right} style={{ width: 8, height: 8, background: '#b4322a', top: 42 }} />
    </div>
  )
})

export const nodeTypes = { action: ActionNode, control: ControlNode, terminal: TerminalNode, unresolved: UnresolvedNode }
