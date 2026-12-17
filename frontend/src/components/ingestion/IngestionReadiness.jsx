import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Cpu, LoaderCircle, RefreshCw } from 'lucide-react'
import { getIngestionReadiness, loadEmbeddingModel } from '../../api/admin'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { IngestionRequestError } from './IngestionRequestError'

export const IngestionReadiness = ({ onAvailabilityChange, uploading }) => {
  const { token } = useAuth()
  const { isVietnamese } = useLanguage()
  const [data, setData] = useState(null)
  const [pending, setPending] = useState('check')
  const [error, setError] = useState(null)
  const [actionError, setActionError] = useState(null)
  const request = useRef(null)
  const text = (vi, en) => isVietnamese ? vi : en

  const run = useCallback(async (action = 'check') => {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setPending(action)
    setError(null)
    setActionError(null)
    onAvailabilityChange(false)
    try {
      if (action === 'prepare' || action === 'retry_prepare') {
        try {
          await loadEmbeddingModel(token, controller.signal)
        } catch (err) {
          if (controller.signal.aborted) return
          setActionError({ status: err.status, message: err.message })
        }
      }
      const result = await getIngestionReadiness(token, controller.signal)
      if (!controller.signal.aborted) {
        setData(result)
        onAvailabilityChange(result.can_upload === true)
      }
    } catch (caught) {
      if (!controller.signal.aborted) setError({ status: caught.status, message: caught.message })
    } finally {
      if (request.current === controller) {
        request.current = null
        setPending('')
      }
    }
  }, [token, onAvailabilityChange])

  useEffect(() => {
    run()
    return () => {
      request.current?.abort()
      request.current = null
    }
  }, [run])

  useEffect(() => {
    if (error || pending || data?.state !== 'preparing') return undefined
    const timer = setTimeout(() => run(), 3000)
    return () => clearTimeout(timer)
  }, [data, pending, error, run])

  const preparing = pending === 'prepare' || pending === 'retry_prepare' || (!error && data?.state === 'preparing')
  const available = !error && !pending && data?.can_upload === true
  const reason = error ? 'embedding_unavailable' : data?.reason
  const descriptions = {
    ready: text('Bạn có thể tải video. Kiểm tra bảo vệ riêng tư tiếp tục khi tác vụ bắt đầu.', 'You can upload video. Privacy checks continue when processing starts.'),
    metadata_unavailable: text('Có thể xử lý video, nhưng mô tả tự động và tìm kiếm theo mô tả có thể bị thiếu.', 'Video processing is available, but automatic descriptions and caption search may be incomplete.'),
    preparing: text('Vui lòng chờ hệ thống chuẩn bị xong trước khi tải video.', 'Please wait for preparation to finish before uploading.'),
    unloaded: text('Bấm Chuẩn bị xử lý để bật dịch vụ xử lý video.', 'Select Prepare processing to start the processing service.'),
    embedding_error: text('Chưa chuẩn bị được dịch vụ. Bạn có thể thử Chuẩn bị lại.', 'Preparation failed. You can retry preparation.'),
    restart_required: text('Dịch vụ cần được khởi động lại. Quản trị viên cần khởi động lại dịch vụ embedding rồi bấm Kiểm tra lại.', 'The embedding service must be restarted by an administrator. Select Check again afterwards.'),
    embedding_unavailable: text('Không kiểm tra được dịch vụ. Kiểm tra kết nối hoặc liên hệ quản trị viên rồi bấm Kiểm tra lại.', 'Unable to check the service. Check the connection or contact an administrator, then select Check again.'),
    worker_unverified: text('Chưa xác minh được tiến trình xử lý và kiểm tra quyền riêng tư. Hãy Kiểm tra lại; nếu vẫn chưa phản hồi, liên hệ quản trị viên.', 'The processing worker and privacy checks could not be verified. Check again; contact an administrator if it still does not respond.'),
    database_unavailable: text('Không truy cập được dữ liệu tác vụ. Kiểm tra lại kết nối hoặc liên hệ quản trị viên.', 'Task storage could not be reached. Check again or contact an administrator.')
  }
  const labels = {
    prepare: text('Chuẩn bị xử lý', 'Prepare processing'),
    retry_prepare: text('Chuẩn bị lại', 'Retry preparation'),
    check: text('Kiểm tra lại', 'Check again')
  }
  const action = error ? 'check' : data?.action || 'check'
  const technical = {
    available: text('Đã xác minh tiến trình nhận tác vụ', 'Worker verified to receive tasks'),
    active: text('Có heartbeat xử lý gần đây', 'Recent processing heartbeat'),
    unverified: text('Chưa xác minh', 'Unverified'),
    initialized: text('Đã khởi tạo mô hình trên worker phản hồi', 'Model initialized on responding workers'),
    checkpoint_verified: text('Worker đã kiểm tra checkpoint; mô hình được nạp khi xử lý', 'Worker verified the checkpoint; model loads when processing starts'),
    not_checked: text('Chưa xác minh', 'Not verified'),
    not_configured: text('Chưa cấu hình', 'Not configured'),
    last_success: text('Tác vụ được quan sát gần nhất tạo mô tả thành công', 'Most recently observed task generated descriptions successfully'),
    last_partial: text('Tác vụ được quan sát gần nhất chỉ tạo được một phần mô tả', 'Most recently observed task generated partial descriptions'),
    last_failure: text('Tác vụ được quan sát gần nhất không tạo được mô tả', 'Most recently observed task failed to generate descriptions')
  }

  return <section className="scene-panel p-4 sm:p-5 font-mono">
    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        <div className={`w-11 h-11 border-2 flex items-center justify-center shrink-0 ${available ? 'border-emerald-600 bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-300' : 'border-amber-600 bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300'}`}>
          <Cpu aria-hidden="true" className="w-6 h-6" />
        </div>
        <div>
          <p className="text-[10px] font-black uppercase text-stone-600 dark:text-stone-400">{text('Trạng thái xử lý video', 'Video processing status')}</p>
          <h2 role="status" aria-live="polite" className="text-base font-black uppercase text-black dark:text-white">
            {preparing ? text('Đang chuẩn bị hệ thống…', 'Preparing the system…') : pending ? text('Đang kiểm tra…', 'Checking…') :
              available ? text('Sẵn sàng tải video', 'Ready to upload video') : text('Chưa sẵn sàng tải video', 'Video processing is not ready')}
          </h2>
          <p className="text-xs font-sans text-stone-600 dark:text-stone-400">{pending ? descriptions[preparing ? 'preparing' : ''] || text('Đang kiểm tra trạng thái dịch vụ.', 'Checking service status.') : descriptions[reason] || descriptions.embedding_unavailable}</p>
          {available && data.vlm === 'not_checked' && <p className="text-[11px] text-stone-600 dark:text-stone-400">{text('Mô tả tự động chưa được xác minh.', 'Automatic descriptions have not been verified.')}</p>}
        </div>
      </div>
      <button type="button" disabled={!!pending || preparing || uploading} onClick={() => run(action)}
        aria-busy={Boolean(pending || preparing)} className={`scene-button shrink-0 ${action === 'check' ? 'scene-button-secondary' : 'scene-button-primary'}`}>
        {pending || preparing ? <LoaderCircle aria-hidden="true" className="w-4 h-4 animate-spin motion-reduce:animate-none" /> : <RefreshCw aria-hidden="true" className="w-4 h-4" />}
        {preparing ? text('Đang chuẩn bị…', 'Preparing…') : pending ? text('Đang kiểm tra…', 'Checking…') : labels[action]}
      </button>
    </div>
    {(error || actionError) && <div className="mt-4"><IngestionRequestError title={text('Không thể xác minh trạng thái xử lý', 'Unable to verify processing readiness')} error={error || actionError} /></div>}
    <details className="mt-4 border-t border-black/20 dark:border-stone-700 pt-3 text-xs">
      <summary className="font-bold cursor-pointer">{text('Chi tiết kỹ thuật', 'Technical details')}</summary>
      <section className="mt-4 space-y-3" aria-label="Embedding Service — Qwen + SigLIP">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold">Embedding Service — Qwen + SigLIP</h3>
          <span className="border border-black/30 dark:border-stone-600 px-2 py-1">{text('Trạng thái chung', 'Shared status')}: {data?.embedding?.state || technical.not_checked}</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[['qwen', 'Qwen'], ['siglip', 'SigLIP']].map(([key, name]) => {
            const metadata = data?.embedding?.models?.[key]
            return <article key={key} aria-label={name} className="min-w-0 border border-black/30 dark:border-stone-600 bg-[#F7F4EE] dark:bg-stone-900 p-4 space-y-3">
              <h4 className="font-black uppercase">{name}</h4>
              {metadata ? <dl className="space-y-2">
                {[
                  ['model', text('Tên mô hình', 'Model')],
                  ['dimension', text('Số chiều vector', 'Vector dimensions')],
                  ['pretrained', text('Bộ trọng số', 'Pretrained weights')],
                  ['version', text('Phiên bản', 'Version')],
                  ['dtype', text('Kiểu dữ liệu', 'Data type')]
                ].filter(([field]) => field === 'model' || field === 'dimension' || metadata[field] != null).map(([field, label]) => (
                  <div key={field} className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3">
                    <dt className="text-stone-600 dark:text-stone-400">{label}</dt>
                    <dd className="min-w-0 break-words [overflow-wrap:anywhere]">{metadata[field] ?? technical.not_checked}</dd>
                  </div>
                ))}
              </dl> : <p className="text-stone-600 dark:text-stone-400">{text('Chưa có metadata từ dịch vụ.', 'Model metadata is not available from the service.')}</p>}
            </article>
          })}
        </div>
        {data?.embedding?.gpu_memory_reserved_mb != null && <p className="text-stone-600 dark:text-stone-400">CUDA reserved: {data.embedding.gpu_memory_reserved_mb} MB</p>}
      </section>
      <dl className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="min-w-0 border border-black/30 dark:border-stone-600 p-4 space-y-2"><dt className="font-bold">Worker</dt><dd>{technical[data?.worker] || technical.not_checked}</dd></div>
        <div className="min-w-0 border border-black/30 dark:border-stone-600 p-4 space-y-2"><dt className="font-bold">YOLO Privacy</dt><dd>{technical[data?.privacy] || technical.not_checked}</dd></div>
        <div className="min-w-0 border border-black/30 dark:border-stone-600 p-4 space-y-2"><dt className="font-bold">VLM</dt><dd>{data?.vlm === 'not_checked' ? text('Đã cấu hình — chưa xác minh', 'Configured — not verified') : technical[data?.vlm] || technical.not_checked}</dd>
          {data?.vlm_checked_at && <dd className="text-stone-600 dark:text-stone-400">{text('Thời điểm tác vụ VLM được quan sát', 'Observed VLM task time')}: {new Date(data.vlm_checked_at).toLocaleString()}</dd>}
        </div>
      </dl>
      {error && <p className="mt-2">{text('Không có dữ liệu trạng thái mới; thông tin cũ có thể đã thay đổi.', 'No fresh status data; previous information may be stale.')}</p>}
      {data?.embedding?.error && <p className="mt-2 break-words">{data.embedding.error}</p>}
      {data?.checked_at && <p className="mt-4 pt-3 border-t border-black/20 dark:border-stone-700 text-stone-600 dark:text-stone-400">{text('Kiểm tra lần cuối', 'Last checked')}: {new Date(data.checked_at).toLocaleString()}</p>}
    </details>
  </section>
}
