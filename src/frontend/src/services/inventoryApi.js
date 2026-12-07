/**
 * Stock figures for the role dashboard.
 *
 * The company keeps one stock list (owner's decision 1, 2026-11-13). Everything here reads it: the transfers
 * are the real transfers between branches (/api/inventory/transfers), not the retired second list
 * (/api/v1/inventory, closed 2026-12-06, B-009).
 */

const API_BASE = import.meta.env.VITE_API_URL || '/api';
const NOT_AVAILABLE = 'Not available right now. The server did not answer.';

/** Stock at risk, by branch or division. */
export async function getInventoryRisk(params = {}) {
  const queryParams = new URLSearchParams();
  if (params.locationId) queryParams.append('locationId', params.locationId);
  if (params.division) queryParams.append('division', params.division);

  try {
    const response = await fetch(`${API_BASE}/v1/analytics/inventory/risk?${queryParams.toString()}`);
    if (!response.ok) throw new Error(NOT_AVAILABLE);
    return response.json();
  } catch {
    throw new Error(NOT_AVAILABLE);
  }
}

/** The newest transfers to or from the person's branches. `direction` is "in" or "out". */
export async function getTransfers(params = {}) {
  const queryParams = new URLSearchParams({ limit: '20' });
  if (params.direction) queryParams.append('direction', params.direction);

  try {
    const response = await fetch(`${API_BASE}/inventory/transfers?${queryParams.toString()}`);
    if (!response.ok) throw new Error(NOT_AVAILABLE);
    return response.json();
  } catch {
    throw new Error(NOT_AVAILABLE);
  }
}
