/**
 * Pieces the production quality screens share: the server calls, formatting, the lookup field,
 * stat tiles, bar lists and the control chart. Everything shown comes from /api/production-quality.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Autocomplete, Box, Chip, CircularProgress, Paper, Stack, TextField, Typography, useTheme } from '@mui/material'
import client from '../../api/client'
import { activateOnKey } from '../../utils/activateOnKey'

const BASE = '/production-quality'
export const pq = {
  get: (path, params) => client.get(`${BASE}${path}`, { params }).then((r) => r.data),
  // A create carries a request key, so a double press or a retry cannot make the record twice.
  post: (path, body, key) => client.post(`${BASE}${path}`, body, key ? { headers: { 'Idempotency-Key': key } } : undefined).then((r) => r.data),
  put: (path, body) => client.put(`${BASE}${path}`, body).then((r) => r.data),
  patch: (path, body) => client.patch(`${BASE}${path}`, body).then((r) => r.data),
  del: (path) => client.delete(`${BASE}${path}`).then((r) => r.data),
}
export const newKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `pq-${Date.now()}-${performance.now()}`)
export const errorText = (e, fallback) => (typeof e?.response?.data?.error === 'string' && e.response.data.error) || fallback

export const usd = (n) => `$${(Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const usd0 = (n) => `$${Math.round(Number(n) || 0).toLocaleString()}`
export const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '')
export const shortDay = (d) => (d ? new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '')
export const dateTime = (d) => (d ? new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
/** A measurement without trailing noise: 0.0125, 48, -0.003. */
export const fmt = (n, places = 4) => (n === null || n === undefined || n === '' || !Number.isFinite(Number(n)) ? '' : String(Number(Number(n).toFixed(places))))
export const pct = (n) => (n === null || n === undefined ? 'No data' : `${n}%`)
export const limitsText = (c) => {
  const u = c.unit ? ` ${c.unit}` : ''
  const lead = c.basis === 'DEVIATION' ? 'target ' : ''
  if (c.lsl !== null && c.usl !== null) return c.basis === 'DEVIATION' && Math.abs(c.lsl + c.usl) < 1e-9 ? `target ±${fmt(c.usl)}${u}` : `${lead}${fmt(c.lsl)} to ${c.usl > 0 && c.basis === 'DEVIATION' ? '+' : ''}${fmt(c.usl)}${u}`
  return c.usl !== null ? `at most ${fmt(c.usl)}${u}` : `at least ${fmt(c.lsl)}${u}`
}

export const NCR_STATUS = {
  OPEN: ['Open', 'warning'], MRB_REVIEW: ['Waiting for MRB', 'info'], DISPOSITIONED: ['Dispositioned', 'primary'], CLOSED: ['Closed', 'success'], CANCELLED: ['Cancelled', 'default'],
}
export const SEVERITY = { MINOR: ['Minor', 'default'], MAJOR: ['Major', 'warning'], CRITICAL: ['Critical', 'error'] }
export const GRADE = { CAPABLE: ['Capable', 'success'], MARGINAL: ['Marginal', 'warning'], NOT_CAPABLE: ['Not capable', 'error'], NOT_RATED: ['Not rated', 'default'] }
export const labelOf = (list, value) => (list || []).find((x) => x.value === value)?.label || value || ''

export function NcrStatusChip({ status }) {
  const [label, color] = NCR_STATUS[status] || [status, 'default']
  return <Chip size="small" label={label} color={color} variant={status === 'CLOSED' || status === 'CANCELLED' ? 'outlined' : 'filled'} />
}
export function ResultChip({ result }) {
  const pass = result === 'PASS' || result === 'PASSED'
  const fail = result === 'FAIL' || result === 'FAILED'
  return <Chip size="small" label={pass ? 'Passed' : fail ? 'Failed' : String(result || '').toLowerCase().replace(/^./, (c) => c.toUpperCase())} color={pass ? 'success' : fail ? 'error' : 'default'} variant={pass ? 'outlined' : 'filled'} />
}

/** The lists every screen needs (defect codes, work centers, plans, what this login may do), loaded once per screen. */
/**
 * The address's search params with one way to change them. Changes are built on the latest value
 * asked for, so two changes made before the router has re-rendered do not undo one another.
 * An empty value removes the param, except for the names in keepEmpty.
 */
export function useAddressParams(keepEmpty = []) {
  const [params, setParams] = useSearchParams()
  const latest = useRef(params)
  useEffect(() => { latest.current = params }, [params])
  const keep = keepEmpty.join(',')
  const update = useCallback((patch, replaceAll = false) => {
    const next = replaceAll ? new URLSearchParams() : new URLSearchParams(latest.current)
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === undefined || (v === '' && !keep.split(',').includes(k))) next.delete(k); else next.set(k, String(v))
    }
    latest.current = next
    setParams(next, { replace: true })
  }, [setParams, keep])
  return [params, update]
}

export function useOptions() {
  const [options, setOptions] = useState(null)
  const [error, setError] = useState(null)
  const load = useCallback(() => pq.get('/options').then((o) => { setOptions(o); setError(null) }).catch((e) => setError(errorText(e, 'Could not load the quality lists'))), [])
  useEffect(() => { load() }, [load])
  return { options, optionsError: error, reloadOptions: load }
}

/** Find a job, stock item, heat, order or customer by typing part of its number or name. */
export function LookupField({ type, label, value, onChange, size = 'small', helperText, disabled, sx }) {
  const [input, setInput] = useState('')
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return undefined
    let live = true
    setLoading(true)
    const timer = setTimeout(() => {
      pq.get('/lookup', { type, q: input }).then((r) => { if (live) setRows(r.data || []) }).catch(() => { if (live) setRows([]) }).finally(() => { if (live) setLoading(false) })
    }, 220)
    return () => { live = false; clearTimeout(timer) }
  }, [type, input, open])
  return (
    <Autocomplete
      size={size} sx={sx} disabled={disabled} open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)}
      options={value && !rows.some((r) => r.id === value.id) ? [value, ...rows] : rows} value={value || null} loading={loading}
      filterOptions={(x) => x} isOptionEqualToValue={(a, b) => a.id === b.id} getOptionLabel={(o) => o.label || ''}
      onChange={(_, v) => onChange(v)} onInputChange={(_, v) => setInput(v)} noOptionsText={input ? 'Nothing found' : 'Nothing to choose from yet'}
      renderOption={(props, o) => (
        <li {...props} key={o.id}>
          <Box><Typography variant="body2">{o.label}</Typography>{o.detail && <Typography variant="caption" color="text.secondary">{o.detail}</Typography>}</Box>
        </li>
      )}
      renderInput={(params) => (
        <TextField {...params} label={label} helperText={helperText} InputProps={{ ...params.InputProps, endAdornment: <>{loading ? <CircularProgress size={16} /> : null}{params.InputProps.endAdornment}</> }} />
      )}
    />
  )
}

export function Stat({ label, value, note, tone, onClick }) {
  return (
    <Paper
      variant="outlined" onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() } } : undefined}
      sx={{ p: 2, height: '100%', cursor: onClick ? 'pointer' : 'default', borderLeft: 4, borderLeftColor: tone ? `${tone}.main` : 'divider', '&:hover': onClick ? { bgcolor: 'action.hover' } : undefined }}
    >
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="h5" fontWeight={700} sx={{ lineHeight: 1.3 }}>{value}</Typography>
      {note && <Typography variant="caption" color="text.secondary">{note}</Typography>}
    </Paper>
  )
}

/** Horizontal bars for a ranked list: one hue, the value written beside each bar. */
export function BarList({ rows, valueOf, format, max, emptyText = 'Nothing in this period.', onPick, ariaLabel }) {
  const top = max ?? Math.max(...rows.map((r) => valueOf(r) || 0), 0)
  if (!rows.length) return <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>{emptyText}</Typography>
  return (
    <Stack spacing={1} role="list" aria-label={ariaLabel}>
      {rows.map((r) => {
        const v = valueOf(r)
        return (
          <Box tabIndex={0} onKeyDown={activateOnKey} key={r.key ?? r.label} role="listitem" onClick={onPick ? () => onPick(r) : undefined} sx={{ cursor: onPick ? 'pointer' : 'default' }}>
            <Stack direction="row" justifyContent="space-between" spacing={2}>
              <Typography variant="body2" noWrap title={r.label}>{r.label}</Typography>
              <Typography variant="body2" fontWeight={600} sx={{ whiteSpace: 'nowrap' }}>{format(r)}</Typography>
            </Stack>
            <Box sx={{ height: 8, borderRadius: 1, bgcolor: 'action.hover', mt: 0.25 }}>
              <Box sx={{ height: 8, borderRadius: 1, bgcolor: 'primary.main', width: `${top > 0 && v > 0 ? Math.max((v / top) * 100, 1.5) : 0}%` }} />
            </Box>
          </Box>
        )
      })}
    </Stack>
  )
}

function useWidth() {
  const ref = useRef(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (!ref.current) return undefined
    const measure = () => setWidth(ref.current ? ref.current.clientWidth : 0)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

/**
 * One control chart: the points in time order, the center line and the control limits.
 * A point that breaks a rule is drawn as a larger diamond in the error color, so it is told apart by
 * shape as well as color. The shaded band is the baseline the limits were worked out from.
 *   points: [{ at, label, value, rules: [numbers], inBaseline, job }]   lines: { center, ucl, lcl }
 */
export function ControlChart({ title, unit, points, lines, valueKey = 'value', rulesKey = 'rules', ruleText = {}, height = 250, specs }) {
  const theme = useTheme()
  const [ref, width] = useWidth()
  const [hover, setHover] = useState(null)
  const data = useMemo(() => points.map((p, i) => ({ ...p, i, y: p[valueKey], flags: p[rulesKey] || [] })).filter((p) => p.y !== null && p.y !== undefined), [points, valueKey, rulesKey])
  const m = { left: 58, right: 86, top: 14, bottom: 26 }
  const w = Math.max(width, 320); const innerW = w - m.left - m.right; const innerH = height - m.top - m.bottom
  const ys = [...data.map((p) => p.y), lines.center, lines.ucl, lines.lcl, ...(specs ? [specs.lsl, specs.usl] : [])].filter((v) => v !== null && v !== undefined)
  let lo = Math.min(...ys); let hi = Math.max(...ys)
  if (!(hi > lo)) { hi += 1; lo -= 1 }
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad
  const n = points.length
  const x = (i) => m.left + (n > 1 ? (i / (n - 1)) * innerW : innerW / 2)
  const y = (v) => m.top + (1 - (v - lo) / (hi - lo)) * innerH
  const path = data.map((p, k) => `${k ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.y).toFixed(1)}`).join(' ')
  const baseline = points.filter((p) => p.inBaseline).length
  const ticks = n > 1 ? [...new Set([0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => Math.round(f * (n - 1))))] : [0]
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => lo + pad + f * (hi - lo - 2 * pad))
  const ink = theme.palette.text.secondary
  const line = (v, label, dash, color = ink) => (v === null || v === undefined ? null : (
    <g key={label}>
      <line x1={m.left} x2={m.left + innerW} y1={y(v)} y2={y(v)} stroke={color} strokeWidth={1} strokeDasharray={dash} />
      <text x={m.left + innerW + 6} y={y(v) + 4} fontSize={11} fill={ink}>{label} {fmt(v)}</text>
    </g>
  ))
  const onMove = (e) => {
    if (!data.length) return
    const box = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - box.left
    let best = data[0]
    for (const p of data) if (Math.abs(x(p.i) - px) < Math.abs(x(best.i) - px)) best = p
    setHover(best)
  }
  const flagged = data.filter((p) => p.flags.length).length
  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 0.5 }}>
        <Typography variant="subtitle2">{title}{unit ? ` (${unit})` : ''}</Typography>
        <Typography variant="caption" color={flagged ? 'error.main' : 'text.secondary'}>{flagged ? `${flagged} point${flagged === 1 ? '' : 's'} flagged` : 'No point flagged'}</Typography>
      </Stack>
      <Box ref={ref} sx={{ position: 'relative', width: '100%' }}>
        {width > 0 && (
          <svg width={w} height={height} role="img" aria-label={`${title}: ${data.length} points, ${flagged} flagged`} onMouseMove={onMove} onMouseLeave={() => setHover(null)} style={{ display: 'block' }}>
            {baseline > 0 && baseline < n && (
              <g>
                <rect x={m.left} y={m.top} width={Math.max(x(baseline - 1) - m.left, 0)} height={innerH} fill={theme.palette.action.hover} />
                <text x={m.left + 4} y={m.top + 12} fontSize={10} fill={ink}>Baseline</text>
              </g>
            )}
            {yTicks.map((t) => <text key={t} x={m.left - 6} y={y(t) + 4} fontSize={11} fill={ink} textAnchor="end">{fmt(t)}</text>)}
            <line x1={m.left} x2={m.left} y1={m.top} y2={m.top + innerH} stroke={theme.palette.divider} />
            <line x1={m.left} x2={m.left + innerW} y1={m.top + innerH} y2={m.top + innerH} stroke={theme.palette.divider} />
            {ticks.map((t) => <text key={t} x={x(t)} y={height - 8} fontSize={11} fill={ink} textAnchor={t === 0 ? 'start' : t === n - 1 ? 'end' : 'middle'}>{shortDay(points[t]?.at)}</text>)}
            {specs && line(specs.usl, 'USL', '2 3', theme.palette.warning.main)}
            {specs && line(specs.lsl, 'LSL', '2 3', theme.palette.warning.main)}
            {line(lines.ucl, 'UCL', '6 4')}
            {line(lines.center, 'CL', undefined)}
            {line(lines.lcl, 'LCL', '6 4')}
            <path d={path} fill="none" stroke={theme.palette.primary.main} strokeWidth={2} strokeLinejoin="round" />
            {data.map((p) => (p.flags.length ? (
              <path key={p.i} d={`M${x(p.i)},${y(p.y) - 6} l6,6 l-6,6 l-6,-6 z`} fill={theme.palette.error.main} stroke={theme.palette.background.paper} strokeWidth={1.5} />
            ) : (
              <circle key={p.i} cx={x(p.i)} cy={y(p.y)} r={n > 90 ? 2.5 : 3.5} fill={theme.palette.primary.main} stroke={theme.palette.background.paper} strokeWidth={1} />
            )))}
            {hover && <line x1={x(hover.i)} x2={x(hover.i)} y1={m.top} y2={m.top + innerH} stroke={ink} strokeWidth={1} strokeDasharray="3 3" />}
          </svg>
        )}
        {hover && (
          <Paper elevation={4} sx={{ position: 'absolute', top: 4, left: Math.min(Math.max(x(hover.i) + 12, 0), Math.max(w - 250, 0)), p: 1, maxWidth: 240, pointerEvents: 'none', zIndex: 2 }}>
            <Typography variant="caption" color="text.secondary" display="block">{hover.label} · {dateTime(hover.at)}</Typography>
            <Typography variant="body2" fontWeight={700}>{fmt(hover.y)}{unit ? ` ${unit}` : ''}</Typography>
            {hover.job && <Typography variant="caption" display="block">Job {hover.job}</Typography>}
            {hover.flags.map((r) => <Typography key={r} variant="caption" color="error.main" display="block">Rule {r}: {ruleText[r] || 'beyond its control limit'}</Typography>)}
          </Paper>
        )}
      </Box>
    </Box>
  )
}
