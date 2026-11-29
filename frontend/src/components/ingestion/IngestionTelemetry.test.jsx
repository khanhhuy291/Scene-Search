import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IngestionTelemetry } from './IngestionTelemetry'
import { QdrantOutput } from './QdrantOutput'

const { addToast } = vi.hoisted(() => ({ addToast: vi.fn() }))
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ addToast }) }))
afterEach(() => vi.useRealTimers())

const running = {
  status: 'processing', progress: 50, started_at: new Date().toISOString(), result: { telemetry: {
    stage: 'vlm', attempt: 2, stage_elapsed_s: 12, heartbeat_at: new Date().toISOString(),
    details: { vlm_attempt: 2, vlm_max_attempts: 2, vlm_timeout_s: 30, chunk_number: 3 },
    metrics: { chunks_completed: 2, sampled_frames: 12, vlm_http_requests: 4 },
    stage_durations_s: { qwen: 4, vlm: 12 },
    events: [{ at: new Date().toISOString(), stage: 'vlm', attempt: 2, message: 'VLM request thất bại', details: { vlm_reason: 'timeout' } }]
  } }
}

describe('ingestion observability', () => {
  it('shows separate playback timers and effective privacy device inside existing details', () => {
    render(<IngestionTelemetry job={{ ...running, result: { telemetry: {
      ...running.result.telemetry, stage: 'playback_anonymization',
      details: { privacy_device: 'cuda:0', privacy_batch_size: 2, privacy_free_vram_mb: 2800, privacy_oom_fallbacks: 0 },
      metrics: { playback_detection_duration_ms: 1234, playback_encode_duration_ms: 567 }
    } } }} />)
    expect(screen.getByText(/Processing details & logs/).closest('details')).not.toHaveAttribute('open')
    expect(screen.getByText(/Privacy device: cuda:0/)).toBeInTheDocument()
    expect(screen.getByText('Privacy detection')).toBeInTheDocument()
    expect(screen.getByText('1.23s')).toBeInTheDocument()
    expect(screen.getByText('H.264 encode / mux')).toBeInTheDocument()
    expect(screen.getByText('0.57s')).toBeInTheDocument()
  })
  it('shows the reported stage and VLM retry rather than guessing from percent', () => {
    render(<IngestionTelemetry job={running} />)
    expect(screen.getByRole('status')).toHaveTextContent('VLM captions and metadata')
    expect(screen.getByText(/VLM request 2\/2/)).toBeInTheDocument()
    const disclosure = screen.getByText(/Processing details & logs/).closest('details')
    expect(disclosure).not.toHaveAttribute('open')
    fireEvent.click(screen.getByText(/Processing details & logs/))
    expect(screen.getByText('VLM request failed')).toBeInTheDocument()
    expect(screen.queryByText('VLM request thất bại')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Ingestion log')).toHaveTextContent('timeout')
    expect(screen.getByText('Completed chunks')).toBeInTheDocument()
  })
  it('reports an old heartbeat without declaring successful or completed work', () => {
    render(<IngestionTelemetry job={{ ...running, result: { telemetry: { ...running.result.telemetry, heartbeat_at: new Date(Date.now() - 40_000).toISOString() } } }} />)
    expect(screen.getByText(/no recent heartbeat/)).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('VLM')
  })
  it('handles old jobs without inventing execution stages', () => {
    render(<IngestionTelemetry job={{ status: 'failed', progress: 50 }} />)
    expect(screen.getByText(/Detailed logs are unavailable for this older job/)).toBeInTheDocument()
  })
  it('shows collection names and actual point IDs, and copies the video filter', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    render(<QdrantOutput job={{ status: 'completed', video_id: 'video-1', result: { qdrant: {
      video_id: 'video-1', ingestion_run_id: 'job-1', collections: [
        { name: 'scene_chunks', kind: 'chunks', point_ids: ['chunk-id-1', 'chunk-id-2'] },
        { name: 'scene_keyframes', kind: 'keyframes', point_ids: ['frame-id-1'] }
      ]
    } } }} />)
    const disclosure = screen.getByText('View point IDs and Qdrant filter').closest('details')
    expect(disclosure).not.toHaveAttribute('open')
    fireEvent.click(screen.getByText('View point IDs and Qdrant filter'))
    expect(screen.getByLabelText('Point IDs scene_chunks')).toHaveValue('chunk-id-1\nchunk-id-2')
    expect(screen.getByLabelText('Point IDs scene_keyframes')).toHaveValue('frame-id-1')
    fireEvent.click(screen.getByRole('button', { name: 'Copy filter' }))
    const filter = JSON.parse(writeText.mock.calls[0][0])
    expect(filter.filter.must).toEqual([
      { key: 'video_id', match: { value: 'video-1' } },
      { key: 'ingestion_run_id', match: { value: 'job-1' } }
    ])
  })
})
