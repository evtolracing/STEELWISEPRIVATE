/**
 * The facility (branch) a job is at, shown right below the job number on every job card (owner, 2026-12-05:
 * "every job card should show the facility right below the job number at all times"). The server works out where
 * the job is (lib/productionView.js jobFacility) and sends it as locationName. A job nothing places still gets the
 * line, saying so, so the line is always there.
 */
import { Typography } from '@mui/material'
import { Factory as FacilityIcon } from '@mui/icons-material'

export const NO_FACILITY = 'Facility not on file'

/** The text of the line: the facility's name, or that none is on file. */
export function facilityText(job) {
  return job?.locationName || NO_FACILITY
}

export default function JobFacility({ job, variant = 'caption', sx }) {
  const name = job?.locationName
  return (
    <Typography variant={variant} data-testid="card-facility" title="Facility"
      sx={{ display: 'flex', alignItems: 'center', gap: 0.5, color: name ? 'text.primary' : 'warning.dark', fontWeight: 600, lineHeight: 1.4, ...sx }}>
      <FacilityIcon sx={{ fontSize: 13 }} aria-hidden />
      <span>{facilityText(job)}</span>
    </Typography>
  )
}
