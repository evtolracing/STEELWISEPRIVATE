/**
 * AccountDashboardPage.jsx — the customer account overview.
 *
 * The signed-in customer's own account (or, for staff, the account chosen in the store, else
 * the one the server names): KPIs, balance and credit, recent orders, shipments and documents,
 * all from /api/enterprise. The branch filter narrows the lists.
 * Route: /account/dashboard
 */
import React, { useEffect, useState } from 'react'
import {
  Box, Typography, Container, Paper, Grid, Chip, Button, MenuItem, FormControl, InputLabel, CircularProgress,
  Avatar, Alert, Breadcrumbs, Link as MuiLink,
  LinearProgress, alpha, Table, TableBody, TableCell, TableHead, TableRow,
} from '@mui/material'
import {
  Business as BranchIcon,
  ShoppingCart as OrderIcon,
  LocalShipping as ShipIcon,
  Description as DocIcon,
  TrendingUp as TrendIcon,
  AccessTime as ETAIcon,
  CheckCircle as OnTimeIcon,
  Warning as PartialIcon,
  Download as ExportIcon,
  CreditCard as CreditIcon,
  Speed as KPIIcon,
  AccountBalance as BalanceIcon,
} from '@mui/icons-material'
import { useNavigate, Link } from 'react-router-dom'
import useEnterpriseAccount from '../../hooks/useEnterpriseAccount'
import {
  listAccountOrders, listAccountShipments, listAccountDocuments, downloadDocument, exportOrdersCSV, DOC_TYPE_LABELS,
} from '../../services/customerAccountApi'
import { activateOnKey } from '../../utils/activateOnKey'
import { SearchableSelect } from '../../components/common/SearchableSelect'

function fmtCurrency(n) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n || 0)
}
const fmtDay = (d) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—')
const statusLabel = (s) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())

function saveBlob(data, filename) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: 'text/csv' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function Section({ title, icon: Icon, action, children, testId }) {
  return (
    <Paper elevation={0} sx={{ p: 2.5, borderRadius: 2, border: '1px solid', borderColor: 'divider', mb: 3 }} data-testid={testId}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
        <Typography variant="subtitle1" fontWeight={700}>
          <Icon sx={{ fontSize: 20, verticalAlign: 'bottom', mr: 0.5 }} />
          {title}
        </Typography>
        {action}
      </Box>
      {children}
    </Paper>
  )
}

function Empty({ children }) {
  return <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>{children}</Typography>
}

export default function AccountDashboardPage() {
  const navigate = useNavigate()
  const {
    account, kpis, loading, error, branches,
    selectedBranch, setSelectedBranch, branchFilter,
    canExport, canViewAll,
  } = useEnterpriseAccount()

  // Recent activity for the account, narrowed by the branch filter.
  const [recent, setRecent] = useState({ orders: [], shipments: [], documents: [] })
  const [recentLoading, setRecentLoading] = useState(false)
  const [recentError, setRecentError] = useState(null)
  const [notice, setNotice] = useState(null)
  const accountId = account?.id
  const branchId = branchFilter.branchId || ''
  useEffect(() => {
    if (!accountId) return
    let live = true
    setRecentLoading(true)
    setRecentError(null)
    const params = branchId ? { branchId } : {}
    Promise.all([listAccountOrders(params), listAccountShipments(params), listAccountDocuments(params)])
      .then(([o, s, d]) => {
        if (!live) return
        setRecent({ orders: (o.data || []).slice(0, 6), shipments: (s.data || []).slice(0, 6), documents: (d.data || []).slice(0, 6) })
      })
      .catch((e) => { if (live) setRecentError(e.message || 'Recent activity could not be loaded') })
      .finally(() => { if (live) setRecentLoading(false) })
    return () => { live = false }
  }, [accountId, branchId])

  const exportCsv = async () => {
    try {
      const { data, filename } = await exportOrdersCSV(branchId ? { branchId } : {})
      saveBlob(data, filename)
    } catch (e) { setNotice(e.message || 'Export failed') }
  }
  const download = async (doc) => {
    try {
      const { data, filename } = await downloadDocument(doc.id)
      saveBlob(data, filename)
    } catch (e) { setNotice(e.message || 'Download failed') }
  }

  if (loading) {
    return (
      <Container maxWidth="lg">
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }}><CircularProgress /></Box>
      </Container>
    )
  }

  if (error) {
    return (
      <Container maxWidth="lg">
        <Alert severity="error" sx={{ mt: 4, borderRadius: 2 }}>{error}</Alert>
      </Container>
    )
  }

  const KPI_CARDS = [
    { label: 'Open Orders', value: kpis?.openOrders || 0, icon: OrderIcon, color: 'primary.main', path: '/account/orders' },
    { label: 'Open Value', value: fmtCurrency(kpis?.openValue), icon: TrendIcon, color: 'success.main', path: '/account/orders' },
    { label: 'Shipped This Week', value: kpis?.shippedThisWeek || 0, icon: ShipIcon, color: 'info.main', path: '/account/shipments' },
    { label: 'Pending Shipments', value: kpis?.pendingShipments || 0, icon: ETAIcon, color: 'warning.main', path: '/account/shipments' },
    { label: 'Partial Shipments', value: kpis?.partialShipments || 0, icon: PartialIcon, color: 'secondary.main', path: '/account/orders' },
    { label: 'On-Time Rate', value: kpis?.onTimeRate == null ? 'No deliveries yet' : `${Number(kpis.onTimeRate).toFixed(1)}%`, icon: OnTimeIcon, color: 'success.main', path: '/account/shipments' },
    { label: 'Documents', value: kpis?.documentsAvailable || 0, icon: DocIcon, color: 'info.main', path: '/account/documents' },
    { label: 'Total Orders', value: kpis?.totalOrders || 0, icon: KPIIcon, color: 'text.secondary', path: '/account/orders' },
  ]
  const totalSpend = (kpis?.branchBreakdown || []).reduce((s, b) => s + (b.totalSpend || 0), 0)
  const creditLimit = account?.creditLimit
  const creditUsed = account?.creditUsed || 0

  return (
    <Container maxWidth="lg">
      <Breadcrumbs sx={{ mb: 2 }}>
        <MuiLink component={Link} to="/" underline="hover" color="inherit">Home</MuiLink>
        <MuiLink component={Link} to="/shop" underline="hover" color="inherit">Shop</MuiLink>
        <Typography color="text.primary">Account</Typography>
      </Breadcrumbs>

      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 3, flexWrap: 'wrap' }}>
        <Avatar sx={{ bgcolor: 'primary.main', width: 48, height: 48 }}><BranchIcon /></Avatar>
        <Box sx={{ flexGrow: 1 }}>
          <Typography component="h1" variant="h5" fontWeight={700} data-testid="account-name">{account?.companyName}</Typography>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
            {account?.accountNumber && <Chip label={`Account ${account.accountNumber}`} size="small" variant="outlined" />}
            {account?.priceLevel && <Chip label={statusLabel(account.priceLevel)} size="small" color="primary" />}
            <Chip label={`${branches.length} ${branches.length === 1 ? 'location' : 'locations'}`} size="small" icon={<BranchIcon sx={{ fontSize: 14 }} />} />
          </Box>
        </Box>
        {canViewAll && branches.length > 1 && (
          <FormControl size="small" sx={{ minWidth: 220 }}>
            <InputLabel>Location</InputLabel>
            <SearchableSelect value={selectedBranch} onChange={e => setSelectedBranch(e.target.value)} label="Location" data-testid="account-branch">
              <MenuItem value="">All locations</MenuItem>
              {branches.map(b => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
            </SearchableSelect>
          </FormControl>
        )}
      </Box>

      {notice && <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}

      <Grid container spacing={2} sx={{ mb: 3 }}>
        {KPI_CARDS.map(kpi => (
          <Grid item xs={6} sm={3} key={kpi.label}>
            <Paper role="button" tabIndex={0} onKeyDown={activateOnKey}
              elevation={0}
              onClick={() => navigate(kpi.path)}
              sx={{
                p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', cursor: 'pointer', transition: 'all 0.15s', height: '100%',
                '&:hover': { borderColor: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.03) },
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
                <kpi.icon sx={{ fontSize: 20, color: kpi.color }} />
                <Typography variant="caption" color="text.secondary" fontWeight={500}>{kpi.label}</Typography>
              </Box>
              <Typography variant={typeof kpi.value === 'string' && kpi.value.length > 12 ? 'body1' : 'h5'} fontWeight={700}>{kpi.value}</Typography>
            </Paper>
          </Grid>
        ))}
      </Grid>

      {recentError && <Alert severity="warning" sx={{ mb: 2 }}>{recentError}</Alert>}

      <Grid container spacing={3}>
        <Grid item xs={12} md={8}>
          <Section title="Recent orders" icon={OrderIcon} testId="account-recent-orders"
            action={<Button size="small" onClick={() => navigate('/account/orders')}>All orders</Button>}>
            {recentLoading ? <LinearProgress /> : recent.orders.length === 0 ? <Empty>No orders yet.</Empty> : (
              <Table size="small">
                <TableHead><TableRow><TableCell>Order</TableCell><TableCell>PO</TableCell><TableCell>Placed</TableCell><TableCell>Status</TableCell><TableCell align="right">Total</TableCell></TableRow></TableHead>
                <TableBody>
                  {recent.orders.map(o => (
                    <TableRow key={o.id} hover>
                      <TableCell><Typography variant="body2" fontWeight={600}>{o.orderNumber}</Typography><Typography variant="caption" color="text.secondary">{o.branchName}</Typography></TableCell>
                      <TableCell>{o.poNumber || '—'}</TableCell>
                      <TableCell>{fmtDay(o.createdAt)}</TableCell>
                      <TableCell><Chip size="small" label={statusLabel(o.status)} /></TableCell>
                      <TableCell align="right">{fmtCurrency(o.total)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Section>

          <Section title="Shipments" icon={ShipIcon} testId="account-recent-shipments"
            action={<Button size="small" onClick={() => navigate('/account/shipments')}>Track shipments</Button>}>
            {recentLoading ? <LinearProgress /> : recent.shipments.length === 0 ? <Empty>No shipments yet.</Empty> : (
              <Table size="small">
                <TableHead><TableRow><TableCell>Shipment</TableCell><TableCell>Order</TableCell><TableCell>Carrier</TableCell><TableCell>Shipped</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>
                  {recent.shipments.map(s => (
                    <TableRow key={s.id} hover>
                      <TableCell><Typography variant="body2" fontWeight={600}>{s.shipmentNumber}</Typography></TableCell>
                      <TableCell>{s.orderNumber}</TableCell>
                      <TableCell>{s.carrier || '—'}</TableCell>
                      <TableCell>{fmtDay(s.shipDate)}</TableCell>
                      <TableCell><Chip size="small" label={statusLabel(s.status)} color={s.status === 'DELIVERED' ? 'success' : 'default'} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Section>

          <Section title="Documents" icon={DocIcon} testId="account-recent-documents"
            action={<Button size="small" onClick={() => navigate('/account/documents')}>Document center</Button>}>
            {recentLoading ? <LinearProgress /> : recent.documents.length === 0 ? <Empty>No documents yet.</Empty> : (
              <Table size="small">
                <TableBody>
                  {recent.documents.map(d => (
                    <TableRow key={d.id} hover>
                      <TableCell><Typography variant="body2" fontWeight={600}>{d.name}</Typography><Typography variant="caption" color="text.secondary">{DOC_TYPE_LABELS[d.type] || d.type} · {d.orderNumber}</Typography></TableCell>
                      <TableCell>{fmtDay(d.createdAt)}</TableCell>
                      <TableCell align="right"><Button size="small" startIcon={<ExportIcon />} onClick={() => download(d)}>Download</Button></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Section>
        </Grid>

        <Grid item xs={12} md={4}>
          <Section title="Balance" icon={BalanceIcon} testId="account-balance">
            <Typography variant="h4" fontWeight={700}>{fmtCurrency(account?.balanceDue)}</Typography>
            <Typography variant="body2" color="text.secondary">
              {account?.openInvoices ? `Due on ${account.openInvoices} open ${account.openInvoices === 1 ? 'invoice' : 'invoices'}` : 'No open invoices'}
              {account?.paymentTerms ? ` · Terms ${account.paymentTerms}` : ''}
            </Typography>
          </Section>

          <Section title="Credit" icon={CreditIcon}>
            {creditLimit == null ? (
              <Empty>No credit limit is set for this account.</Empty>
            ) : (
              <>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                  <Typography variant="body2" color="text.secondary">Credit limit</Typography>
                  <Typography variant="body2" fontWeight={600}>{fmtCurrency(creditLimit)}</Typography>
                </Box>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1 }}>
                  <Typography variant="body2" color="text.secondary">Used (open orders and unpaid invoices)</Typography>
                  <Typography variant="body2" fontWeight={600}>{fmtCurrency(creditUsed)}</Typography>
                </Box>
                <LinearProgress variant="determinate" value={Math.min(100, (creditUsed / (creditLimit || 1)) * 100)}
                  color={creditUsed / (creditLimit || 1) > 0.8 ? 'warning' : 'primary'} sx={{ height: 8, borderRadius: 4, mb: 1 }} />
                <Typography variant="caption" color="text.secondary">{fmtCurrency(creditLimit - creditUsed)} available</Typography>
              </>
            )}
          </Section>

          <Section title="Spend by location" icon={BranchIcon}>
            {(kpis?.branchBreakdown || []).length === 0 ? <Empty>No orders yet.</Empty> : kpis.branchBreakdown.map(br => (
              <Box key={br.branchId} sx={{ mb: 2 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5, gap: 1 }}>
                  <Typography variant="body2" fontWeight={600}>{br.name}</Typography>
                  <Typography variant="body2" fontWeight={600} color="success.main">{fmtCurrency(br.totalSpend)}</Typography>
                </Box>
                <LinearProgress variant="determinate" value={totalSpend ? Math.min(100, (br.totalSpend / totalSpend) * 100) : 0} sx={{ height: 6, borderRadius: 3 }} />
                <Typography variant="caption" color="text.secondary">{br.openOrders} open</Typography>
              </Box>
            ))}
          </Section>

          {canExport && (
            <Button fullWidth variant="outlined" startIcon={<ExportIcon />} onClick={exportCsv} data-testid="account-export">
              Export orders (CSV)
            </Button>
          )}
        </Grid>
      </Grid>
    </Container>
  )
}
