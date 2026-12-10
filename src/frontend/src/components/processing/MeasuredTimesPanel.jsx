/**
 * MeasuredTimesPanel.jsx: the "Measured times" tab of Admin > Processing Recipes.
 *
 * For each kind of machine the shop has: the recipe that times its steps, how many steps finished on the floor with
 * time recorded, and how the time recorded compares with the estimate each step carried. Where a recipe runs slower
 * or faster than the floor, it suggests the run time measured, and the button opens the recipe with that figure filled
 * in for a person to check and save. Nothing is changed from here by itself.
 * Data: GET /api/processing-recipes/measured (lib/measuredTimes.js on the server).
 */
import { useEffect, useState } from 'react'
import {
  Box, Paper, Typography, Button, Table, TableHead, TableBody, TableRow, TableCell, Alert, Stack, CircularProgress, Chip, TextField, MenuItem,
} from '@mui/material'
import { getMeasuredTimes } from '../../services/processingRecipesApi'
import { measuredVerdict } from './measuredText'

const PERIODS = [30, 90, 180, 365]

export default function MeasuredTimesPanel({ onAdjustRecipe, onNewRecipe, canEdit = true }) {
  const [days, setDays] = useState(90)
  const [state, setState] = useState({ loading: true, rows: [], steps: 0, error: null })

  useEffect(() => {
    let current = true
    setState((s) => ({ ...s, loading: true, error: null }))
    getMeasuredTimes(days)
      .then((res) => { if (current) setState({ loading: false, rows: res.data || [], steps: res.steps || 0, error: null }) })
      .catch((e) => { if (current) setState({ loading: false, rows: [], steps: 0, error: e.message }) })
    return () => { current = false }
  }, [days])

  if (state.loading) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box>
  if (state.error) return <Alert severity="error">{state.error}</Alert>

  return (
    <Box data-testid="measured-times">
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          How long finished steps took on the floor, against the estimate each one was planned with. A recipe is judged once
          five steps planned from it are finished. A step planned with a planner's own minutes is not counted against the recipe.
        </Typography>
        <TextField select size="small" label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))} sx={{ width: 160 }}>
          {PERIODS.map((d) => <MenuItem key={d} value={d}>Last {d} days</MenuItem>)}
        </TextField>
      </Stack>
      {state.rows.length === 0 ? (
        <Alert severity="info">No kinds of machine are on file yet. Add them on the Shop Floor under Manage Types.</Alert>
      ) : (
        <Paper variant="outlined" sx={{ borderRadius: 2 }}>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ bgcolor: 'grey.50' }}>
                <TableCell><strong>Kind of machine</strong></TableCell>
                <TableCell><strong>Recipe that times it</strong></TableCell>
                <TableCell align="right"><strong>Steps finished</strong></TableCell>
                <TableCell align="right"><strong>Typical time recorded</strong></TableCell>
                <TableCell><strong>Against the estimate</strong></TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {state.rows.map((row) => {
                const v = measuredVerdict(row)
                return (
                  <TableRow key={row.kind} data-testid={`measured-${row.kind}`}>
                    <TableCell>{row.label}</TableCell>
                    <TableCell>{row.recipe ? `${row.recipe.code || ''} ${row.recipe.name || ''}`.trim() : <Chip size="small" color="warning" variant="outlined" label="No recipe" />}</TableCell>
                    <TableCell align="right">{row.finished}</TableCell>
                    <TableCell align="right">{row.medianMinutes ? `${row.medianMinutes} min` : ''}</TableCell>
                    <TableCell><Typography variant="body2" color={v.color}>{v.text}</Typography></TableCell>
                    <TableCell align="right">
                      {canEdit && row.recipe && row.suggestedRunMinutesPerUnit != null && (
                        <Button size="small" onClick={() => onAdjustRecipe?.(row)}>Open the recipe at {row.suggestedRunMinutesPerUnit} min</Button>
                      )}
                      {canEdit && !row.recipe && <Button size="small" onClick={() => onNewRecipe?.(row)}>Add a recipe</Button>}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </Paper>
      )}
    </Box>
  )
}
