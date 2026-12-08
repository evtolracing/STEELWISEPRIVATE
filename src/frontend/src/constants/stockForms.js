/**
 * What a stock item is called, by the form it really comes in (owner, 2026-12-08: "many materials come in coils but
 * [coil is] being used wrong ... bring to industry standards"). Pure, so it is unit tested (src/backend/test/stockForms.test.js).
 *
 * The terms, as metals service centers use them:
 *   - Coil: flat-rolled strip wound on itself (master coil from the mill, slit coil after slitting). Only material that
 *     is really on a coil is a coil. Wire and strapping also come on coils, but they keep their own form.
 *   - Sheet: flat material under 3/16" (0.1875") thick, usually ordered by gauge, often cut to length from a coil.
 *   - Plate: flat material 3/16" thick and over, ordered by fractional or decimal inches.
 *   - Bar, rod, tube, beam (structural), rebar, wire: long products, stocked as single lengths or bundles.
 *   - Stock item: the general word for any tracked piece, bundle or coil, each with its own tag (item number) and heat.
 * The record that holds a stock item is called Coil in the database and in code (coilNumber, /api/coils). That is a
 * code name only: nothing a person reads calls an item a coil unless its form is COIL.
 */
export const PLATE_MIN_IN = 0.1875

export const FORM_LABELS = {
  COIL: 'Coil', SHEET: 'Sheet', PLATE: 'Plate', BAR: 'Bar', TUBE: 'Tube', BEAM: 'Beam',
  REBAR: 'Rebar', WIRE: 'Wire', ROD: 'Rod', SUPPLY: 'Supply',
}

/** A one-line reminder of what each form means, shown under the form picker when receiving. */
export const FORM_HINTS = {
  COIL: 'Flat-rolled strip wound on a coil (master or slit coil): weighed, with inside and outside diameter',
  SHEET: 'Flat, under 3/16" thick: by the sheet or a bundle of sheets',
  PLATE: 'Flat, 3/16" thick and over: by the plate',
  BAR: 'Solid bar (round, flat, square, hex): single lengths or a bundle',
  TUBE: 'Tube or pipe: single lengths or a bundle',
  BEAM: 'Beam or other structural shape: by the length',
  REBAR: 'Reinforcing bar: by the bundle',
  WIRE: 'Wire, on a coil or spool, under its own form',
  ROD: 'Rod (plastics and wire rod)',
  SUPPLY: 'Shelf goods counted by the piece',
}

/** Sheet or plate, by thickness, for flat material whose form was not given. */
export function flatFormFor(thicknessIn) {
  const t = Number(thicknessIn)
  return Number.isFinite(t) && t >= PLATE_MIN_IN - 1e-9 ? 'PLATE' : 'SHEET'
}

/**
 * The form to start the Receive form with for a purchase order line: the ordered product's form, or Supply for a line
 * counted by the piece. Anything else is left for the receiver to choose: it is never assumed to be a coil.
 */
export function receiveFormFor(line) {
  const ordered = String(line?.product?.form || '').toUpperCase()
  if (FORM_LABELS[ordered]) return ordered
  if (String(line?.unit || '').toUpperCase() === 'EA') return 'SUPPLY'
  return ''
}

/** "1 coil", "3 plates", "12 stock items" when the forms are mixed or unknown. */
export function countOf(n, form = null) {
  const count = Number(n) || 0
  const word = form && FORM_LABELS[form] && form !== 'SUPPLY' ? FORM_LABELS[form].toLowerCase() : 'stock item'
  return `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`
}
