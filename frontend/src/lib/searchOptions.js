// Starting cutoff; tune against relevant/irrelevant examples for each model.
export const DEFAULT_MIN_SCORE = 0.25
export const DEFAULT_SEARCH_OPTIONS = { strategy: 'direct', mode: 'siglip_qwen_rrf', limit: 24, minScore: DEFAULT_MIN_SCORE, filters: {} }
export const METADATA_FILTERS = [
  ['weather', 'Weather', 'rain, clear'],
  ['timeofday', 'Time of day', 'night, day'],
  ['scene', 'Scene type', 'urban, residential'],
  ['objects_all', 'Required objects (all)', 'car, person'],
  ['objects_any', 'Objects (any)', 'truck, bus'],
  ['dataset', 'Dataset', 'uploads']
]
export const filterDraft = (filters = {}) => Object.fromEntries(
  METADATA_FILTERS.map(([key]) => [key, (filters[key] || []).join(', ')])
)
export const metadataFilters = (draft, previous = {}) => {
  const filters = { ...previous }
  for (const [key] of METADATA_FILTERS) {
    const values = [...new Set((draft[key] || '').split(',').map(value => value.trim()).filter(Boolean))]
    if (values.length) filters[key] = values
    else delete filters[key]
  }
  return filters
}
