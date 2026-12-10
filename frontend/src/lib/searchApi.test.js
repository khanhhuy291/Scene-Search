import { afterEach, describe, expect, it, vi } from 'vitest'
import { searchScenes } from './searchApi'

afterEach(() => vi.unstubAllGlobals())
const response = { results: [], total: 0, total_chunks: 0, similarity_floor: 0.4, filters_applied: { weather: ['rain'] } }
describe('chunk search API contract', () => {
  it('sends filters and cosine cutoff on the first page and subsequent pages', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => response })
    vi.stubGlobal('fetch', fetch)
    const options = { query: 'đường mưa', strategy: 'agentic', mode: 'qwen_caption_rrf', minScore: 0.4, filters: { weather: ['rain'] } }
    const result = await searchScenes(options)
    await searchScenes({ ...options, cursor: 'page-2' })
    const bodies = fetch.mock.calls.map(([, request]) => JSON.parse(request.body))
    expect(bodies[0]).toMatchObject({ query: 'đường mưa', strategy: 'agentic', mode: 'qwen_caption_rrf', min_score: 0.4, filters: options.filters, cursor: null })
    expect(bodies[1]).toEqual({ ...bodies[0], cursor: 'page-2' })
    expect(result).toMatchObject({ totalChunks: 0, similarityFloor: 0.4, filtersApplied: options.filters })
  })
  it('preserves explicit zero and maps actual chunk counts and moment cosine scores', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      ...response, total: 1, total_chunks: 2, total_keyframes: 99,
      results: [{ id: 'c1', video_id: 'v1', chunks_matched: 2, keyframes_matched: 99,
        ts_start_s: 0, ts_end_s: 8, score: 0.03,
        matched_moments: [{ id: 'c1', ts_start_s: 0, ts_end_s: 8, similarity_scores: { qwen: 0.6 } }] }]
    }) }))
    const result = await searchScenes({ query: 'rain', minScore: 0 })
    expect(JSON.parse(fetch.mock.calls[0][1].body).min_score).toBe(0)
    expect(result.totalChunks).toBe(2)
    expect(result.scenes[0].keyframesMatched).toBe(2)
    expect(result.scenes[0].matchingMoments[0].similarityScores).toEqual({ qwen: 0.6 })
  })
})
