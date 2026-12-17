import React, { useEffect, useState } from 'react'
import { Check } from 'lucide-react'

const LABELS = {
  worker_starting: 'Starting worker', model_preflight: 'Preparing models',
  validate_ingestion_owner: 'Validating video and job ownership',
  waiting_for_video_lock: 'Waiting for video lock', acquire: 'Downloading and validating video',
  decode_sample_privacy: 'Decoding, sampling and anonymizing frames',
  siglip_embedding_scene_building: 'SigLIP embeddings and scene boundaries',
  keyframe_selection: 'Selecting keyframes', qwen_embedding_retained: 'Qwen image embeddings',
  qwen: 'Qwen image embeddings', vlm: 'VLM captions and metadata',
  caption_embedding_pooling: 'Caption embeddings and vector pooling', chunk_completed: 'Chunk processed',
  preview_generation: 'Rendering previews', media_generation: 'Rendering previews',
  playback_anonymization: 'Anonymizing and encoding video',
  playback_verification: 'Verifying playback timeline', media_upload: 'Uploading media',
  persistence: 'Preparing index records', vector_preflight: 'Checking Qdrant schema',
  vector_persistence: 'Writing Qdrant points', publication: 'Publishing the index',
  completed: 'Completed', error: 'Failed'
}
const VI_LABELS = {
  worker_starting: 'Khởi động worker', model_preflight: 'Chuẩn bị mô hình',
  validate_ingestion_owner: 'Kiểm tra video và quyền xử lý', waiting_for_video_lock: 'Chờ quyền xử lý video',
  acquire: 'Tải và kiểm tra video', decode_sample_privacy: 'Giải mã, lấy mẫu và ẩn danh khung hình',
  siglip_embedding_scene_building: 'Tạo vector SigLIP và phân cảnh', keyframe_selection: 'Chọn khung hình',
  qwen_embedding_retained: 'Tạo vector ảnh Qwen', qwen: 'Tạo vector ảnh Qwen', vlm: 'Tạo mô tả và metadata',
  caption_embedding_pooling: 'Tạo và tổng hợp vector mô tả', chunk_completed: 'Đã xử lý phân cảnh',
  preview_generation: 'Tạo bản xem trước', media_generation: 'Tạo bản xem trước',
  playback_anonymization: 'Ẩn danh và mã hóa video', playback_verification: 'Kiểm tra thời gian phát',
  media_upload: 'Tải tài nguyên lên', persistence: 'Chuẩn bị dữ liệu chỉ mục', vector_preflight: 'Kiểm tra cấu trúc Qdrant',
  vector_persistence: 'Lưu vector Qdrant', publication: 'Công bố chỉ mục', completed: 'Hoàn tất', error: 'Thất bại'
}
export const ingestionStageLabel = (stage, isVietnamese = false) => (isVietnamese ? VI_LABELS[stage] : LABELS[stage]) || stage || (isVietnamese ? 'Đang chờ thông tin giai đoạn' : 'Waiting for stage information')
export const seconds = (value) => {
  if (value == null || !Number.isFinite(Number(value))) return '—'
  const n = Math.max(0, Math.round(Number(value)))
  return n >= 60 ? `${Math.floor(n / 60)}m ${n % 60}s` : `${n}s`
}
const STAGES = [
  { label: 'Acquire', description: 'Prepare models and validate the source video' },
  { label: 'Build & Embed Scenes', description: 'Sample frames, build chunks and generate image/caption vectors' },
  { label: 'Render Previews', description: 'Anonymize video and verify the playback timeline' },
  { label: 'Upload Media', description: 'Store verified playback and keyframe thumbnails' },
  { label: 'Persist Vectors', description: 'Write chunk points to Qdrant' },
  { label: 'Finalize Index', description: 'Publish the searchable version in PostgreSQL' }
]
const stageIndex = (stage, metrics) => {
  if (stage === 'vector_preflight') return metrics.chunks_completed > 0 ? 4 : 0
  if (['worker_starting', 'model_preflight', 'validate_ingestion_owner', 'waiting_for_video_lock', 'acquire'].includes(stage)) return 0
  if (['decode_sample_privacy', 'siglip_embedding_scene_building', 'keyframe_selection', 'qwen_embedding_retained', 'qwen', 'vlm', 'caption_embedding_pooling', 'chunk_completed'].includes(stage)) return 1
  if (['preview_generation', 'media_generation', 'playback_anonymization', 'playback_verification'].includes(stage)) return 2
  if (stage === 'media_upload') return 3
  if (['persistence', 'vector_persistence'].includes(stage)) return 4
  if (['publication', 'completed'].includes(stage)) return 5
  return -1
}
const COUNTERS = {
  decode_frames: 'Decoded frames', sampling_frames: 'Sampled frames', privacy_frames: 'Verified samples',
  siglip_frames: 'SigLIP frames', chunks_completed: 'Completed chunks', keyframes_persisted: 'Persisted keyframes',
  qwen_frames_encoded: 'Qwen images', qwen_cache_hits: 'Qwen cache hits',
  vlm_http_requests: 'Completed VLM requests', vlm_scenes_success: 'Successful VLM chunks',
  vlm_scenes_failed: 'Failed VLM chunks', caption_vectors_ready: 'Caption vectors',
  playback_frames: 'Anonymized playback frames', playback_verified_frames: 'Verified playback frames',
  thumbnails_uploaded: 'Uploaded thumbnails'
}
const PLAYBACK_TIMINGS = {
  playback_decode_duration_ms: 'Playback decode',
  playback_conversion_duration_ms: 'Image conversion / rotation',
  playback_detection_duration_ms: 'Privacy detection',
  playback_blur_resize_duration_ms: 'Privacy blur / resize',
  playback_encode_duration_ms: 'H.264 encode / mux',
  playback_verification_duration_ms: 'Playback verification'
}
const LEGACY_MESSAGES = {
  'Worker nhận job': 'Worker received the job',
  'Đã publish dữ liệu tìm kiếm': 'Search index published',
  'Dùng lại bản đã ingest': 'Reusing the existing ingestion',
  'Kiểm tra schema/kết nối Qdrant trước xử lý': 'Checking Qdrant connectivity and schema',
  'Đã xử lý chunk': 'Chunk processed',
  'Gửi request sinh caption/metadata': 'Requesting captions and metadata',
  'VLM request thất bại': 'VLM request failed'
}

export const IngestionTelemetry = ({ job }) => {
  const [now, setNow] = useState(Date.now())
  const running = ['processing', 'queued', 'pending', 'retrying'].includes(job.status)
  useEffect(() => {
    if (!running) return undefined
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running])
  if (job.status === 'completed' && job.result?.duplicate === true) {
    return <section className="bg-white dark:bg-[#1C1A17] border-3 border-black shadow-[6px_6px_0px_0px_#000] p-6 space-y-4 min-w-0">
      <h2 className="text-sm font-black uppercase pb-3 border-b-2 border-black">PIPELINE EXECUTION STAGES</h2>
      <p className="text-xs">Skipped — existing results reused. No pipeline stages were executed for this upload.</p>
    </section>
  }
  const telemetry = job.result?.telemetry
  const details = telemetry?.details || {}
  const metrics = { ...job.result?.metrics, ...telemetry?.metrics, ...details }
  const heartbeat = Date.parse(telemetry?.heartbeat_at)
  const age = Number.isFinite(heartbeat) ? Math.max(0, (now - heartbeat) / 1000) : 0
  const current = job.status === 'completed' ? 5 : stageIndex(telemetry?.stage === 'error' ? details.failed_stage : telemetry?.stage, metrics)
  const events = telemetry?.events || []
  return <section className="bg-white dark:bg-[#1C1A17] border-3 border-black shadow-[6px_6px_0px_0px_#000] p-6 space-y-4 min-w-0">
    <h2 className="text-sm font-black uppercase pb-3 border-b-2 border-black">PIPELINE EXECUTION STAGES</h2>
    <div className="space-y-2">
      {STAGES.map((stage, index) => {
        const done = job.status === 'completed' || (current >= 0 && index < current)
        const active = index === current && running
        return <div key={stage.label} className={`flex items-start gap-4 p-3 border-2 transition-all ${done ? 'bg-[#F7F4EE] dark:bg-stone-900 border-black' : active ? 'bg-black text-white border-black shadow-[3px_3px_0px_0px_#FF5500]' : 'bg-white dark:bg-[#1C1A17] border-black/30 opacity-60'}`}>
          <div className={`w-6 h-6 border flex items-center justify-center text-xs font-black shrink-0 ${done ? 'bg-[#00D084] text-black border-black' : active ? 'bg-[#FF5500] text-black border-white' : 'bg-stone-200 text-stone-600 border-black'}`}>
            {done ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : active ? '▶' : index + 1}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-black uppercase">{stage.label}</p>
            <p className="text-[11px] opacity-80 mt-0.5">{stage.description}</p>
            {active && telemetry && <p role="status" className="text-[11px] font-bold mt-1 text-[#FF5500]">{ingestionStageLabel(telemetry.stage)} · {seconds(Number(telemetry.stage_elapsed_s || 0) + age)}</p>}
          </div>
        </div>
      })}
    </div>
    {!telemetry ? <p className="text-[11px] text-stone-500">{['queued', 'pending'].includes(job.status) ? 'Waiting for the worker to start.' : 'Detailed logs are unavailable for this older job.'}</p> : <>
      <p className={`text-[11px] ${running && age > 20 ? 'text-amber-700' : 'text-stone-500'}`}>
        Attempt {telemetry.attempt} · {seconds(Number(telemetry.attempt_elapsed_s || 0) + (running ? age : 0))}
        {running && ` · Updated ${seconds(age)} ago${age > 20 ? ' — no recent heartbeat; check the worker or connection.' : ''}`}
        {details.chunk_number != null && ` · Chunk ${details.chunk_number}`}
      </p>
      {telemetry.stage === 'vlm' && <p className="text-[11px] text-stone-500">VLM request {details.vlm_attempt || 1}/{details.vlm_max_attempts || '—'} · timeout {details.vlm_timeout_s || '—'}s</p>}
      <details className="border-t border-black/10 pt-3 text-[11px]">
        <summary className="font-bold cursor-pointer uppercase">Processing details & logs ({events.length})</summary>
        <dl className="grid grid-cols-2 gap-x-5 gap-y-2 my-3">
          {Object.entries(COUNTERS).filter(([key]) => metrics[key] != null).map(([key, label]) => <div key={key} className="flex justify-between gap-2"><dt className="text-stone-500">{label}</dt><dd className="font-bold">{metrics[key]}</dd></div>)}
        </dl>
        {details.privacy_device && <p>Privacy device: {details.privacy_device} · Batch: {metrics.privacy_batch_size} · Initial free VRAM: {metrics.privacy_free_vram_mb} MiB · OOM fallbacks: {metrics.privacy_oom_fallbacks}</p>}
        {details.privacy_device_reason && <p className="text-stone-500">{details.privacy_device_reason}</p>}
        <details className="my-3"><summary className="cursor-pointer font-bold">Stage timings</summary>
          <dl className="space-y-1 mt-2">{Object.entries(telemetry.stage_durations_s || {}).map(([stage, value]) => <div key={stage} className="flex justify-between gap-4"><dt>{ingestionStageLabel(stage)}</dt><dd>{seconds(value)}</dd></div>)}</dl>
          {Object.entries(PLAYBACK_TIMINGS).some(([key]) => metrics[key] != null) && <>
            <p className="font-bold mt-3">Playback breakdown (separate from stage totals)</p>
            <dl className="space-y-1 mt-2">{Object.entries(PLAYBACK_TIMINGS).filter(([key]) => metrics[key] != null).map(([key, label]) => <div key={key} className="flex justify-between gap-4"><dt>{label}</dt><dd>{(Number(metrics[key]) / 1000).toFixed(2)}s</dd></div>)}</dl>
          </>}
        </details>
        <div className="max-h-56 overflow-auto bg-[#F7F4EE] dark:bg-stone-900 border border-black/20 p-3 space-y-2" aria-label="Ingestion log">
          {events.map((event, index) => <div key={`${event.at}-${index}`} className="border-b border-black/10 pb-2">
            <p className="text-stone-500">{new Date(event.at).toLocaleTimeString()} · attempt {event.attempt} · {ingestionStageLabel(event.stage)}</p>
            <p>{event.message === event.stage ? ingestionStageLabel(event.stage) : LEGACY_MESSAGES[event.message] || event.message}</p>
            {event.details?.vlm_reason && <p className="text-amber-700">Reason: {event.details.vlm_reason}{event.details.will_retry ? ' · retry scheduled' : ''}</p>}
            {event.details?.chunk_number != null && <p>Chunk {event.details.chunk_number}{event.details.vlm_status ? ` · metadata: ${event.details.vlm_status}` : ''}</p>}
          </div>)}
          {events.length === 0 && <p className="text-stone-500">No processing events recorded yet.</p>}
        </div>
      </details>
    </>}
  </section>
}
