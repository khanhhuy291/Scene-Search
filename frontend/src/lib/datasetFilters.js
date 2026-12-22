export const MAX_DATASET_QUERY_LENGTH = 2000
export const DEFAULT_DATASET_FILTERS = { query: '', savedFrom: '', savedTo: '', sort: 'saved_desc' }

export const hasDatasetFilters = filters => Boolean(filters.query.trim() || filters.savedFrom || filters.savedTo)

const midnight = (value, nextDay = false) => {
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(0)
  date.setFullYear(year, month - 1, day + (nextDay ? 1 : 0))
  date.setHours(0, 0, 0, 0)
  return date.toISOString()
}

export const datasetListParams = (page, filters = DEFAULT_DATASET_FILTERS) => {
  const params = new URLSearchParams({ page: String(page), page_size: '10' })
  if (filters.query.trim()) params.set('q', filters.query.trim())
  if (filters.savedFrom) params.set('saved_from', midnight(filters.savedFrom))
  // Next local midnight includes the entire last day, including DST changes.
  if (filters.savedTo) params.set('saved_before', midnight(filters.savedTo, true))
  if (filters.sort !== DEFAULT_DATASET_FILTERS.sort) params.set('sort', filters.sort)
  return params
}
