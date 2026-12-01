/**
 * Provenance lookup: the history of one stock item or one heat, read from the records:
 * the heat and its mill, the mill and lab tests, every stock movement and the trace events.
 * Backed by GET /api/heats/provenance/:identifier.
 */
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Box,
  Typography,
  Paper,
  Grid,
  Button,
  Stack,
  TextField,
  InputAdornment,
  Divider,
  Chip,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Alert,
  CircularProgress,
  Avatar,
} from '@mui/material'
import {
  Search as SearchIcon,
  Verified as VerifiedIcon,
  Factory as MillIcon,
  Warehouse as WarehouseIcon,
  Person as CustomerIcon,
  Timeline as TimelineIcon,
  Description as CertIcon,
  Print as PrintIcon,
  Place as PlaceIcon,
  Error as ErrorIcon,
} from '@mui/icons-material'
import { TraceTimeline } from '../../components/traceability'
import { StatusChip } from '../../components/common'
import { lookupProvenance } from '../../api'

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '')
const fmtLb = (n) => (n == null ? null : `${Number(n).toLocaleString('en-US')} lb`)

function Fact({ label, value }) {
  if (value == null || value === '') return null
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="body2">{value}</Typography>
    </Box>
  )
}

export default function ProvenanceLookupPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [searchQuery, setSearchQuery] = useState(params.get('q') || '')
  const [searchResult, setSearchResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  const runSearch = async (raw) => {
    const q = String(raw || '').trim()
    if (!q) return
    setLoading(true)
    setError(null)
    try {
      setSearchResult(await lookupProvenance(q))
    } catch (err) {
      setError(err?.response?.data?.error || err.message || 'Could not look that up')
      setSearchResult(null)
    } finally {
      setLoading(false)
    }
  }

  // The search is kept in the address, so a lookup survives a reload and can be shared.
  const q = params.get('q') || ''
  useEffect(() => { if (q) runSearch(q) }, [q])

  const handleSearch = () => {
    const next = searchQuery.trim()
    if (!next) return
    if (next === q) runSearch(next)
    else setParams({ q: next })
  }

  const unit = searchResult?.unit
  const heat = searchResult?.heat
  const summary = searchResult?.summary || {}

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>
      <Box sx={{ px: 3, py: 2.5, bgcolor: 'primary.dark', color: 'primary.contrastText', mb: 3, '@media print': { display: 'none' } }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <Avatar sx={{ width: 56, height: 56, bgcolor: 'rgba(255,255,255,0.15)' }}>
            <VerifiedIcon sx={{ fontSize: 30 }} />
          </Avatar>
          <Box>
            <Typography component="h1" variant="h4" fontWeight={700}>Provenance Lookup</Typography>
            <Typography variant="body2" sx={{ opacity: 0.85 }}>
              The history of any stock item or heat: mill, tests, receipts, processing and shipments
            </Typography>
          </Box>
        </Box>
      </Box>

      <Box sx={{ px: 3, pb: 3 }}>
        <Paper sx={{ p: 3, mb: 3, '@media print': { display: 'none' } }}>
          <Typography variant="h6" gutterBottom>Find a stock item or heat</Typography>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
            <TextField
              inputProps={{ 'aria-label': 'Stock item number or heat number', 'data-testid': 'provenance-search' }}
              fullWidth
              placeholder="Stock item number or heat number"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
              InputProps={{ startAdornment: (<InputAdornment position="start"><SearchIcon /></InputAdornment>) }}
            />
            <Button variant="contained" onClick={handleSearch} disabled={!searchQuery.trim() || loading} sx={{ minWidth: 150 }}>
              Search
            </Button>
          </Stack>
        </Paper>

        {error && (
          <Alert severity="warning" sx={{ mb: 3 }} onClose={() => setError(null)}>{error}</Alert>
        )}

        {loading && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box>
        )}

        {searchResult && !loading && (
          <Grid container spacing={3} data-testid="provenance-result">
            <Grid item xs={12} md={4}>
              <Stack spacing={3}>
                <Paper sx={{ p: 2 }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 1 }}>
                    <Box>
                      <Typography variant="overline" color="text.secondary">
                        {searchResult.kind === 'HEAT' ? 'Heat' : 'Stock item'}
                      </Typography>
                      <Typography variant="h6" fontWeight={600}>{unit.unitNumber}</Typography>
                      {searchResult.kind !== 'HEAT' && unit.heatNumber && (
                        <Typography variant="body2" color="text.secondary">Heat {unit.heatNumber}</Typography>
                      )}
                    </Box>
                    {unit.status && <StatusChip status={unit.status} />}
                  </Box>
                  <Stack direction="row" spacing={1} sx={{ mb: 1.5, flexWrap: 'wrap', gap: 0.5 }}>
                    {unit.grade && <Chip label={unit.grade} size="small" color="primary" variant="outlined" />}
                    {unit.form && unit.form !== 'HEAT' && <Chip label={unit.form} size="small" variant="outlined" />}
                    {unit.qualityStatus && <StatusChip status={unit.qualityStatus} size="small" />}
                  </Stack>
                  <Divider sx={{ my: 1.5 }} />
                  <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
                    <Fact label="Weight" value={fmtLb(unit.weight)} />
                    <Fact label="Size" value={unit.dimensions} />
                    <Fact label="Location" value={unit.location} />
                    <Fact label="Owner" value={unit.ownerName} />
                    <Fact label="Cut from" value={unit.parentUnit} />
                    <Fact label="Stock items from this heat" value={searchResult.kind === 'HEAT' ? unit.stockItems : null} />
                    <Fact label="Cast" value={heat ? fmtDate(heat.castDate) : null} />
                  </Box>
                  {heat && (
                    <Button size="small" sx={{ mt: 1.5 }} onClick={() => navigate(`/heats/${heat.id}`)}>
                      Open heat {heat.heatNumber}
                    </Button>
                  )}
                </Paper>

                <Paper sx={{ p: 2 }}>
                  <Typography variant="h6" gutterBottom>Certificates and tests</Typography>
                  {searchResult.certificates.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">
                      No mill test report or test results are on file for this heat.
                    </Typography>
                  ) : (
                    <List dense>
                      {searchResult.certificates.map((cert) => (
                        <ListItem key={cert.id} sx={{ px: 0 }}>
                          <ListItemIcon sx={{ minWidth: 36 }}>
                            {cert.result === 'FAIL' ? <ErrorIcon color="error" fontSize="small" /> : cert.verified ? <VerifiedIcon color="success" fontSize="small" /> : <CertIcon fontSize="small" />}
                          </ListItemIcon>
                          <ListItemText
                            primary={`${cert.name}${cert.result ? `: ${cert.result}` : ''}`}
                            secondary={[cert.issuer, fmtDate(cert.date)].filter(Boolean).join(' | ')}
                          />
                        </ListItem>
                      ))}
                    </List>
                  )}
                </Paper>

                <Paper sx={{ p: 2 }}>
                  <Typography variant="h6" gutterBottom>Journey summary</Typography>
                  <List dense>
                    <ListItem sx={{ px: 0 }}>
                      <ListItemIcon sx={{ minWidth: 36 }}><MillIcon fontSize="small" color="primary" /></ListItemIcon>
                      <ListItemText primary="Mill" secondary={summary.origin || 'Not recorded'} />
                    </ListItem>
                    <ListItem sx={{ px: 0 }}>
                      <ListItemIcon sx={{ minWidth: 36 }}><WarehouseIcon fontSize="small" color="primary" /></ListItemIcon>
                      <ListItemText primary="Received at" secondary={summary.receivedAt || 'No receipt recorded'} />
                    </ListItem>
                    {searchResult.kind !== 'HEAT' && (
                      <ListItem sx={{ px: 0 }}>
                        <ListItemIcon sx={{ minWidth: 36 }}><PlaceIcon fontSize="small" color="primary" /></ListItemIcon>
                        <ListItemText primary="Now at" secondary={summary.currentLocation || 'Not assigned'} />
                      </ListItem>
                    )}
                    <ListItem sx={{ px: 0 }}>
                      <ListItemIcon sx={{ minWidth: 36 }}><CustomerIcon fontSize="small" color="primary" /></ListItemIcon>
                      <ListItemText primary="Shipped to" secondary={summary.deliveredTo || 'Not shipped yet'} />
                    </ListItem>
                  </List>
                </Paper>
              </Stack>
            </Grid>

            <Grid item xs={12} md={8}>
              <Paper sx={{ p: 3 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
                  <Typography variant="h6">Complete trace history</Typography>
                  <Button onClick={() => window.print()} variant="outlined" size="small" startIcon={<PrintIcon />} sx={{ '@media print': { display: 'none' } }}>
                    Print report
                  </Button>
                </Box>
                <TraceTimeline events={searchResult.journey} />
              </Paper>
            </Grid>
          </Grid>
        )}

        {!searchResult && !loading && !error && (
          <Paper sx={{ p: 6, textAlign: 'center' }}>
            <TimelineIcon sx={{ fontSize: 64, color: 'text.disabled', mb: 2 }} />
            <Typography variant="h6" color="text.secondary">
              Enter a stock item number or a heat number to see where it came from and where it went
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              The number is on the stock tag and on the mill test report
            </Typography>
          </Paper>
        )}
      </Box>
    </Box>
  )
}
