/**
 * Icon Map — Maps icon name strings from the server to MUI icon components.
 * This allows the backend to store icon names as strings while the frontend
 * resolves them to actual React components dynamically.
 */

import { ContentCut } from '@mui/icons-material'
import { Settings } from '@mui/icons-material'
import { LocalShipping } from '@mui/icons-material'
import { Water } from '@mui/icons-material'
import { BuildCircle } from '@mui/icons-material'
import { Router } from '@mui/icons-material'
import { Straighten } from '@mui/icons-material'
import { AlignVerticalBottom } from '@mui/icons-material'
import { GridOn } from '@mui/icons-material'
import { FlashOn } from '@mui/icons-material'
import { FactCheck } from '@mui/icons-material'
import { Inventory2 } from '@mui/icons-material'
import { Build } from '@mui/icons-material'
import { CallSplit } from '@mui/icons-material'
import { AutoFixHigh } from '@mui/icons-material'
import { Carpenter } from '@mui/icons-material'
import { Handyman } from '@mui/icons-material'
import { PrecisionManufacturing } from '@mui/icons-material'
import { Construction } from '@mui/icons-material'
import { Engineering } from '@mui/icons-material'
import { Science } from '@mui/icons-material'
import { Speed } from '@mui/icons-material'
import { Warehouse } from '@mui/icons-material'
import { ViewInAr } from '@mui/icons-material'
import { Hub } from '@mui/icons-material'
import { Memory } from '@mui/icons-material'
import { Layers } from '@mui/icons-material'
import { Category } from '@mui/icons-material'
import { Tune } from '@mui/icons-material'
import { Agriculture } from '@mui/icons-material'
import { Hardware } from '@mui/icons-material'
import { Plumbing } from '@mui/icons-material'
import { ElectricalServices } from '@mui/icons-material'
import { Factory } from '@mui/icons-material'

/**
 * Map of icon name (string) → MUI Icon Component
 * When adding new work center types, add their icon name here.
 */
export const ICON_MAP = {
  ContentCut,
  Settings,
  LocalShipping,
  Water,
  BuildCircle,
  Router,
  Straighten,
  AlignVerticalBottom,
  GridOn,
  FlashOn,
  FactCheck,
  Inventory2,
  Build,
  CallSplit,
  AutoFixHigh,
  Carpenter,
  Handyman,
  PrecisionManufacturing,
  Construction,
  Engineering,
  Science,
  Speed,
  Warehouse,
  ViewInAr,
  Hub,
  Memory,
  Layers,
  Category,
  Tune,
  Agriculture,
  Hardware,
  Plumbing,
  ElectricalServices,
  Factory,
}

/**
 * All available icon names (for the type editor dropdown)
 */
export const AVAILABLE_ICONS = Object.keys(ICON_MAP)

/**
 * Resolve an icon name to a component, with fallback
 */
export function resolveIcon(iconName) {
  return ICON_MAP[iconName] || ICON_MAP.Settings
}
