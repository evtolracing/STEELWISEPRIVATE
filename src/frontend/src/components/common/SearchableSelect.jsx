/**
 * Searchable dropdowns for picking a record (a customer, supplier, material grade, branch, machine, person and the like).
 *
 * The owner's rule (2026-12-05): every dropdown that picks from a list of records opens with the whole list showing,
 * scrolls, and has a search box at the top that narrows it as you type.
 *
 *   <SearchableTextField>  takes the place of <TextField select>   (same props, `select` is implied)
 *   <SearchableSelect>     takes the place of <Select>              (same props, inside a FormControl)
 *
 * The children are the same <MenuItem>s as before. Typing filters them by their text; the value, onChange and every
 * other prop behave exactly as MUI's own. An item whose value is '' ("All", "None") always stays. Group headings
 * (<ListSubheader>) stay while one of their items matches. At most SHOWN items are drawn at once so a list of
 * thousands stays quick; the search reaches all of them. Enter picks the first match.
 */
import { Children, cloneElement, isValidElement, useMemo, useState } from 'react'
import { InputAdornment, ListSubheader, MenuItem, Select, TextField } from '@mui/material'
import { Search as SearchIcon } from '@mui/icons-material'

export const SHOWN = 200

/** Text of a menu item, for matching: its children, and a ListItemText's primary and secondary. */
export function textOf(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (isValidElement(node)) {
    const p = node.props || {}
    return [textOf(p.children), textOf(p.primary), textOf(p.secondary)].filter(Boolean).join(' ')
  }
  return ''
}

const isHeading = (child) => isValidElement(child) && child.type === ListSubheader
const norm = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').trim()
/** Every word typed has to appear somewhere in the item ("a36 plate" finds "Plate A36 hot rolled"). */
export function matches(text, query) {
  const words = norm(query).split(' ').filter(Boolean)
  if (!words.length) return true
  const t = norm(text)
  return words.every((w) => t.includes(w))
}
const isChosen = (value, itemValue) => (Array.isArray(value) ? value.includes(itemValue) : value === itemValue)

/**
 * The search box, then the items that match. Items that are chosen but filtered out are kept hidden so the field
 * still shows the chosen value.
 */
export function filterItems(children, query, value) {
  const all = Children.toArray(children).filter(isValidElement)
  const out = []
  let heading = null
  let shown = 0
  let matched = 0
  let selectable = 0
  for (const child of all) {
    if (isHeading(child)) { heading = child; continue }
    const v = child.props.value
    if (v !== undefined && v !== '') selectable += 1
    const keep = v === '' || (v === undefined && !query) || (v !== undefined && matches(textOf(child), query))
    if (keep && v !== undefined && v !== '') matched += 1
    if (keep && shown < SHOWN) {
      if (heading) { out.push(heading); heading = null }
      out.push(child)
      if (v !== undefined && v !== '') shown += 1
    } else if (v !== undefined && isChosen(value, v)) {
      out.push(cloneElement(child, { disabled: true, style: { ...(child.props.style || {}), display: 'none' } }))
    }
  }
  return { items: out, matched, selectable, shown }
}

function SearchBox({ query, setQuery }) {
  return (
    <ListSubheader sx={{ pt: 1, pb: 1, lineHeight: 'normal', bgcolor: 'background.paper', zIndex: 2 }}>
      <TextField
        size="small"
        autoFocus
        fullWidth
        placeholder="Type to search"
        value={query}
        inputProps={{ 'aria-label': 'Search the list', 'data-testid': 'dropdown-search' }}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            // The first item that matches what was typed; "All" or "None" only when nothing else is there.
            const list = e.currentTarget.closest('ul')
            const live = 'li[role="option"]:not([aria-disabled="true"])'
            const first = list?.querySelector(`${live}:not([data-value=""])`) || list?.querySelector(live)
            if (first) first.click()
            return
          }
          // Arrow keys move into the list, Escape and Tab close it; every other key types into the box.
          if (!['ArrowDown', 'ArrowUp', 'Escape', 'Tab'].includes(e.key)) e.stopPropagation()
        }}
      />
    </ListSubheader>
  )
}

function useSearchableMenu(children, value, selectProps = {}) {
  const [query, setQuery] = useState('')
  const { items, matched, selectable, shown } = useMemo(() => filterItems(children, query, value), [children, query, value])
  const note = (text) => <MenuItem disabled key="__note" sx={{ fontStyle: 'italic', whiteSpace: 'normal' }}>{text}</MenuItem>
  const notes = []
  if (!selectable) notes.push(note('Nothing to choose from yet'))
  else if (!matched) notes.push(note(`Nothing matches "${query}"`))
  else if (matched > shown) notes.push(note(`Showing ${shown} of ${matched}. Type to narrow the list.`))
  const menuProps = selectProps.MenuProps || {}
  const paperProps = menuProps.PaperProps || {}
  const props = {
    ...selectProps,
    MenuProps: {
      ...menuProps,
      autoFocus: false,
      PaperProps: { ...paperProps, sx: { maxHeight: 420, ...(paperProps.sx || {}) } },
      // The menu's focus trap puts the cursor on the menu itself once it has opened; move it into the search box.
      TransitionProps: {
        ...(menuProps.TransitionProps || {}),
        onEntered: (node, appearing) => {
          node?.querySelector?.('input[data-testid="dropdown-search"]')?.focus()
          menuProps.TransitionProps?.onEntered?.(node, appearing)
        },
      },
    },
    onOpen: (e) => { setQuery(''); selectProps.onOpen?.(e) },
    onClose: (e) => { setQuery(''); selectProps.onClose?.(e) },
  }
  return { props, items: [<SearchBox key="__search" query={query} setQuery={setQuery} />, ...items, ...notes] }
}

/** A <TextField select> with a search box at the top of its list. */
export function SearchableTextField({ children, SelectProps, value, ...rest }) {
  const { props, items } = useSearchableMenu(children, value, SelectProps)
  return <TextField select value={value} SelectProps={props} {...rest}>{items}</TextField>
}

/** A <Select> with a search box at the top of its list. */
export function SearchableSelect({ children, value, MenuProps, onOpen, onClose, ...rest }) {
  const { props, items } = useSearchableMenu(children, value, { MenuProps, onOpen, onClose })
  return <Select value={value} {...rest} {...props}>{items}</Select>
}

export default SearchableSelect
