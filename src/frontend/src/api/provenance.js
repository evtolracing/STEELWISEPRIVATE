import client from './client'

// Provenance lookup: what is on file for a heat or a stock item number.
export const lookupProvenance = (identifier) => client.get(`/heats/provenance/${encodeURIComponent(identifier)}`).then(r => r.data)

export default { lookupProvenance }
