import client from './client'

// Work centers (machines). They are added, changed and removed on Shop Floor through services/dispatchApi.js.
export const getWorkCenters = (params) => client.get('/work-centers', { params }).then(r => r.data)

export default { getWorkCenters }
