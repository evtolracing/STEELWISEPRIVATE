import { useState } from 'react'
import { Autocomplete, Stack, TextField, Tooltip } from '@mui/material'
import { useAuth } from '../../hooks/useAuth'
import { roleLabel } from '../../config/roleAccess'

const ALL = '__all__'
const OWN = '__own__'

/**
 * A top-bar picker the person can type into to find a choice. Its hint sits above it and is hidden
 * while the list is open, so it never covers the first choice (owner report, 2026-12-02).
 */
export function SearchPicker({ label, hint, options, value, onChange, disabled, testId, minWidth }) {
  const [open, setOpen] = useState(false)
  const [hover, setHover] = useState(false)
  const selected = options.find((o) => o.value === value) || null
  return (
    <Tooltip title={hint} placement="top" open={hover && !open} disableInteractive>
      <Autocomplete
        size="small"
        sx={{ minWidth }}
        options={options}
        value={selected}
        disabled={disabled}
        disableClearable
        autoHighlight
        open={open}
        onOpen={() => setOpen(true)}
        onClose={() => setOpen(false)}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        groupBy={(o) => o.group || ''}
        getOptionLabel={(o) => o.label}
        isOptionEqualToValue={(o, v) => o.value === v.value}
        onChange={(_, o) => o && onChange(o.value)}
        noOptionsText="No match"
        // Wide enough for a full branch or role name on one line.
        slotProps={{ popper: { placement: 'bottom-start', style: { width: 'fit-content', minWidth: 280 } } }}
        renderOption={(props, o) => {
          const { key, ...rest } = props
          return <li key={key} {...rest} data-testid={o.testId}>{o.label}</li>
        }}
        renderInput={(params) => (
          <TextField {...params} label={label} placeholder="Type to search" inputProps={{ ...params.inputProps, 'data-testid': testId }} />
        )}
      />
    </Tooltip>
  )
}

/**
 * The branch the person works in, and for a system administrator the role to preview.
 *
 * The branch list is the branches the login may see (the server sends it with /auth/me). A login held
 * to one branch sees that branch and cannot change it; a login that sees every branch may narrow to
 * one or look at all of them. The server applies the choice to every record it sends
 * (src/backend/src/lib/viewScope.js), so the whole application follows it, not only one page.
 */
export default function ViewControls() {
  const { user, realRole, previewRole, branchId, setBranch, setViewAsRole } = useAuth()
  const branches = user?.branches || []
  const allBranches = Boolean(user?.allBranches)
  const previewable = user?.previewableRoles || []
  const custom = user?.previewableCustomRoles || []

  const showBranch = branches.length > 0 || allBranches
  const branchValue = branchId || (allBranches || branches.length !== 1 ? ALL : branches[0].id)
  const branchOptions = [
    ...(allBranches || branches.length > 1 ? [{ value: ALL, label: user?.branchScope === 'ALL' ? 'All locations' : 'All my locations' }] : []),
    ...branches.map((b) => ({ value: b.id, label: b.name || b.code })),
  ]
  const roleOptions = [
    { value: OWN, label: `${roleLabel(realRole)} (me)` },
    ...previewable.map((r) => ({ value: r, label: roleLabel(r) })),
    ...custom.map((r) => ({ value: r.name, label: r.displayName, group: 'Custom roles', testId: `view-as-${r.name}` })),
  ]

  return (
    <Stack direction="row" spacing={1} sx={{ mr: 1, display: { xs: 'none', sm: 'flex' } }}>
      {showBranch && (
        <SearchPicker
          label="Location"
          hint={branches.length === 1 && !allBranches ? 'Your location' : 'Records shown are from this location'}
          options={branchOptions}
          value={branchValue}
          disabled={branches.length === 1 && !allBranches}
          onChange={(v) => setBranch(v === ALL ? '' : v)}
          testId="branch-picker"
          minWidth={190}
        />
      )}
      {previewable.length > 0 && (
        <SearchPicker
          label="View as"
          hint="See the menu, pages and records another role sees. View-only."
          options={roleOptions}
          value={previewRole || OWN}
          onChange={(v) => setViewAsRole(v === OWN ? '' : v)}
          testId="view-as-picker"
          minWidth={210}
        />
      )}
    </Stack>
  )
}
