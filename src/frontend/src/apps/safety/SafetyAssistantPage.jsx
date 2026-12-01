/**
 * Safety assistant: questions answered from the live safety records (/api/safety/assistant). With an AI
 * service set up the answer is written by it from those records; without one it is a summary built
 * straight from the records. Every answer lists the records it used.
 */
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Alert, Box, Button, Chip, Paper, Stack, TextField, Typography } from '@mui/material'
import { safetyApi, useLookups, errorText, BranchField, SafetyPage } from './safetyCommon'

const SUGGESTIONS = [
  'What is our TRIR and DART, and how many days since the last recordable?',
  'Which corrective actions are overdue?',
  'Which inspections are overdue or failed?',
  'What permits are in force right now?',
  'What are the most common at-risk observations?',
  'Who is overdue on safety training?',
  'Is any stop-work in force?',
]
const LINKS = { incident: (id) => `/safety/incidents/${id}`, capa: (id) => `/safety/capa?open=${id}`, inspection: (id) => `/safety/inspections/${id}`, permit: (id) => `/safety/permits/${id}`, observation: () => '/safety/observations', stopWork: (id) => `/safety/stop-work/${id}` }

/** Bold (**x**) and bullet lines, nothing else: the answer is shown as text, never as HTML. */
function Answer({ text }) {
  return (
    <Box>
      {String(text).split('\n').map((line, i) => {
        const bullet = /^\s*[-*]\s+/.test(line)
        const parts = line.replace(/^\s*[-*]\s+/, '').split(/(\*\*[^*]+\*\*)/g)
        return (
          <Typography key={i} variant="body2" component="div" sx={{ pl: bullet ? 2 : 0, textIndent: bullet ? -10 : 0, mt: !bullet && i ? 1 : 0 }}>
            {bullet && '• '}{parts.map((p, j) => (p.startsWith('**') && p.endsWith('**') ? <b key={j}>{p.slice(2, -2)}</b> : <span key={j}>{p}</span>))}
          </Typography>
        )
      })}
    </Box>
  )
}

export default function SafetyAssistantPage() {
  const navigate = useNavigate()
  const { lookups } = useLookups()
  const [branch, setBranch] = useState('')
  const [question, setQuestion] = useState('')
  const [thread, setThread] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const end = useRef(null)
  useEffect(() => { end.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' }) }, [thread.length])

  const ask = async (q) => {
    const text = (q ?? question).trim()
    if (!text) return
    setBusy(true); setError(null); setQuestion('')
    try {
      const r = await safetyApi.post('/assistant', { question: text, locationId: branch || undefined })
      setThread((t) => [...t, { q: text, ...r }])
    } catch (e) { setError(errorText(e, 'The assistant could not answer')); setQuestion(text) } finally { setBusy(false) }
  }

  return (
    <SafetyPage
      title="Safety assistant"
      subtitle="Ask about incidents, rates, corrective actions, inspections, permits, observations, training or stop-work. Answers come from the records on file."
      actions={<BranchField lookups={lookups} value={branch} onChange={setBranch} allowAll sx={{ minWidth: 180 }} />}
    >
      <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 2 }}>
        {SUGGESTIONS.map((s) => <Chip key={s} label={s} onClick={() => ask(s)} disabled={busy} variant="outlined" />)}
      </Stack>
      <Stack spacing={2} sx={{ mb: 2 }}>
        {thread.map((m, i) => (
          <Paper key={i} variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>{m.q}</Typography>
            {m.note && <Alert severity="info" sx={{ mb: 1 }}>{m.note}</Alert>}
            <Answer text={m.answer} />
            <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} sx={{ mt: 1 }} alignItems="center">
              <Typography variant="caption" color="text.secondary">{m.mode === 'ai' ? 'Written by the AI service from these records:' : 'Built from these records:'}</Typography>
              {(m.sources || []).map((s) => <Chip key={`${s.type}-${s.id}`} size="small" label={s.number} onClick={() => navigate(LINKS[s.type](s.id))} />)}
              {!(m.sources || []).length && <Typography variant="caption" color="text.secondary">the safety totals</Typography>}
            </Stack>
          </Paper>
        ))}
        {!thread.length && <Typography variant="body2" color="text.secondary">Pick a question above or type your own.</Typography>}
        <div ref={end} />
      </Stack>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <Stack direction="row" spacing={1} component="form" onSubmit={(e) => { e.preventDefault(); ask() }}>
        <TextField fullWidth size="small" label="Your question" value={question} onChange={(e) => setQuestion(e.target.value)} inputProps={{ maxLength: 1000 }} />
        <Button type="submit" variant="contained" disabled={busy || !question.trim()}>{busy ? 'Looking…' : 'Ask'}</Button>
      </Stack>
    </SafetyPage>
  )
}
