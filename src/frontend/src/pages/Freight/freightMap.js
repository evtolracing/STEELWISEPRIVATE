/**
 * Road miles for a shipment from the map service (services/mapService.js), when a map key is set up for the site.
 * Without a key the server's estimate is used instead (straight line between ZIP areas times a road factor), and
 * the screens say which of the two they are showing.
 */
import { getMapboxToken, geocodeAddress, getRouteDirections } from '../../services/mapService'

export const hasMap = () => Boolean(getMapboxToken())

const addressOf = (p) => [p.address, p.city, [p.state, p.zipCode].filter(Boolean).join(' ')].filter(Boolean).join(', ')

/** [lng, lat] of a place: the point the server already has when it is exact, else the map service's answer for its address. */
async function coordinatesOf(place) {
  if (place.point?.from === 'COORDINATES') return [place.point.lng, place.point.lat]
  const address = addressOf(place)
  if (address) {
    try {
      const found = await geocodeAddress(address)
      if (found?.coordinates) return found.coordinates
    } catch { /* fall through to the ZIP area */ }
  }
  return place.point ? [place.point.lng, place.point.lat] : null
}

/**
 * The driving route from the branch through the stops in order.
 * Returns { miles, legs: [{ miles, minutes }], geometry, coordinates } or throws when the map service has no answer.
 */
export async function roadRoute(origin, stops) {
  if (!hasMap()) throw new Error('No map key is set up for this site')
  const coordinates = await Promise.all([origin, ...stops].map(coordinatesOf))
  if (coordinates.some((c) => !c) || coordinates.length < 2) throw new Error('An address on this route could not be found on the map')
  const route = await getRouteDirections(coordinates, { profile: 'driving' })
  const legs = (route.legs || []).map((l) => ({ miles: Math.round(l.distance * 0.000621371 * 10) / 10, minutes: Math.round(l.duration / 60) }))
  return { miles: Math.round(route.distance * 10) / 10, legs, geometry: route.geometry, coordinates }
}

/** When the truck reaches each stop: the drive of each leg plus half an hour at each earlier stop. */
export function etasFrom(legs, departAt, stopMinutes = 30) {
  const start = departAt ? new Date(departAt).getTime() : null
  let clock = 0
  let milesFromStart = 0
  return legs.map((leg, i) => {
    clock += leg.minutes + (i > 0 ? stopMinutes : 0)
    milesFromStart = Math.round((milesFromStart + leg.miles) * 10) / 10
    return { miles: leg.miles, minutes: leg.minutes, milesFromStart, eta: start === null || Number.isNaN(start) ? null : new Date(start + clock * 60000).toISOString() }
  })
}

export const SOURCE_LABEL = {
  MAP: 'Road miles from the map service',
  ESTIMATE: 'Estimate: straight line between ZIP areas x 1.2',
  ENTERED: 'Miles entered by hand',
}
