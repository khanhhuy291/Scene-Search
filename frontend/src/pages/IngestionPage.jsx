import React, { useEffect, useRef, useState } from 'react'
import { Activity, AlertTriangle, CheckCircle2, Database, UploadCloud } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { getIngestionStats, listIngestionJobs, uploadVideo } from '../api/ingestion'
import { IngestionReadiness } from '../components/ingestion/IngestionReadiness'
import { IngestionRequestError } from '../components/ingestion/IngestionRequestError'
import { JobTable } from '../components/ingestion/JobTable'
import { VideoDropzone } from '../components/ingestion/VideoDropzone'
import { useToast } from '../context/ToastContext'
import { useAuth } from '../context/AuthContext'
import { useLanguage } from '../context/LanguageContext'
import { ingestionStatusLabel } from '../lib/ingestionStatus'

const PAGE_SIZE = 20

export const IngestionPage = () => {
  const navigate = useNavigate()
  const { addToast } = useToast()
  const { token, user } = useAuth()
  const { isVietnamese } = useLanguage()
  const text = (vi, en) => isVietnamese ? vi : en
  const [filter, setFilter] = useState('all')
  const [page, setPage] = useState(1)
  const [reload, setReload] = useState(0)
  const [listing, setListing] = useState({ key: '', jobs: [], total: 0, loading: true, error: null })
  const [statistics, setStatistics] = useState({ session: '', data: null, loading: true, error: null })
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploadError, setUploadError] = useState(null)
  const [canUpload, setCanUpload] = useState(false)
  const uploadRequest = useRef(null)
  const session = `${user?.id}:${token}`
  const key = JSON.stringify([session, filter, page])
  const current = listing.key === key ? listing : { jobs: [], total: 0, loading: true, error: null }
  const stats = statistics.session === session ? statistics : { data: null, loading: true, error: null }

  useEffect(() => {
    const controller = new AbortController()
    setListing({ key, jobs: [], total: 0, loading: true, error: null })
    listIngestionJobs({ status: filter, token, signal: controller.signal, offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE }).then(result => {
      if (controller.signal.aborted) return
      const last = Math.max(1, Math.ceil(result.total / PAGE_SIZE))
      if (page > last) { setPage(last); return }
      setListing({ key, jobs: result.items, total: result.total, loading: false, error: null })
    }).catch(error => {
      if (!controller.signal.aborted) setListing({ key, jobs: [], total: 0, loading: false, error })
    })
    return () => controller.abort()
  }, [key, filter, token, page, reload])

  useEffect(() => {
    const controller = new AbortController()
    setStatistics({ session, data: null, loading: true, error: null })
    getIngestionStats({ token, signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setStatistics({ session, data, loading: false, error: null })
    }).catch(error => {
      if (!controller.signal.aborted) setStatistics({ session, data: null, loading: false, error })
    })
    return () => controller.abort()
  }, [session, token, reload])

  useEffect(() => {
    setUploading(false); setUploadError(null); setCanUpload(false)
    return () => { uploadRequest.current?.abort(); uploadRequest.current = null }
  }, [session])

  const refresh = () => setReload(value => value + 1)
  const handleUpload = async file => {
    if (!canUpload || uploadRequest.current) return
    const controller = new AbortController()
    uploadRequest.current = controller
    setUploading(true); setUploadProgress(0); setUploadError(null)
    try {
      const job = await uploadVideo(file, value => { if (!controller.signal.aborted) setUploadProgress(value) }, token, controller.signal)
      if (controller.signal.aborted) return
      addToast(job.result?.duplicate === true
        ? text('Video đã tồn tại. Kết quả được tái sử dụng, không xử lý lại.', 'This video already exists. Existing results are reused without reprocessing.')
        : text('Đã tải video và xếp hàng xử lý.', 'Video uploaded and queued for processing.'), job.result?.duplicate === true ? 'info' : 'success')
      navigate(`/ingest/jobs/${encodeURIComponent(job.task_id)}`)
    } catch (error) {
      if (!controller.signal.aborted && error.name !== 'AbortError') setUploadError(error)
    } finally {
      if (uploadRequest.current === controller) { uploadRequest.current = null; setUploading(false) }
    }
  }
  const totalPages = Math.max(1, Math.ceil(current.total / PAGE_SIZE))

  return <main className="ingestion-workspace max-w-[1700px] mx-auto px-4 sm:px-8 py-6 pb-32 space-y-6 font-sans">
    <header className="space-y-3 border-b-2 border-black dark:border-[#2E2A25] pb-6">
      <div className="inline-flex items-center gap-2 px-2.5 py-1 scene-panel font-mono text-[10px] font-black uppercase">
        <UploadCloud aria-hidden="true" className="w-3 h-3 text-[#FF5500]" />{text('Quản trị // Tiếp nhận video', 'Operations // Video ingestion')}
      </div>
      <h1 className="text-2xl sm:text-3xl font-black uppercase tracking-tight leading-tight">{text('Quản lý tiếp nhận video', 'Video ingestion management')}</h1>
      <p className="text-xs text-stone-600 dark:text-stone-400">{text('Kiểm tra dịch vụ, tải video và theo dõi quá trình xử lý để đưa phân cảnh vào tìm kiếm.', 'Check service readiness, upload video and track processing to make its scenes searchable.')}</p>
    </header>
    <section aria-label={text('Thống kê công việc', 'Job statistics')} className="grid grid-cols-2 lg:grid-cols-4 gap-4 font-mono">
      {[
        [text('Tổng công việc', 'Total jobs'), 'total', Database, 'text-[#FF5500]'],
        [text('Đang chờ / xử lý', 'Waiting / processing'), 'in_progress', Activity, 'text-amber-700 dark:text-amber-300'],
        [text('Hoàn tất', 'Completed'), 'completed', CheckCircle2, 'text-emerald-700 dark:text-emerald-300'],
        [text('Cần chú ý', 'Needs attention'), 'failed', AlertTriangle, 'text-red-700 dark:text-red-300']
      ].map(([label, field, Icon, color]) => <div key={field} className="scene-panel p-4 sm:p-5 space-y-2">
        <div className="flex items-center justify-between gap-2"><span className="text-[10px] font-black uppercase text-stone-600 dark:text-stone-400">{label}</span><Icon aria-hidden="true" className={`w-4 h-4 shrink-0 ${color}`} /></div>
        <p aria-busy={stats.loading} className="text-3xl font-black tabular-nums">{stats.loading ? '…' : stats.error ? '—' : stats.data[field]}</p>
      </div>)}
    </section>
    {stats.error && <IngestionRequestError title={text('Không thể tải thống kê', 'Unable to load statistics')} error={stats.error} onRetry={refresh} />}
    <IngestionReadiness onAvailabilityChange={setCanUpload} uploading={uploading} />
    <VideoDropzone onUpload={handleUpload} uploading={uploading} uploadProgress={uploadProgress} disabled={!canUpload}
      errorNotice={uploadError && <IngestionRequestError title={text('Không thể tải video', 'Unable to upload video')} error={uploadError} />}
      onFileChange={() => setUploadError(null)} />
    <section aria-label={text('Lọc công việc', 'Job filters')} className="flex flex-wrap gap-2">
      {['all', 'pending', 'queued', 'processing', 'retrying', 'completed', 'reused', 'failed', 'cancelled'].map(status => <button type="button" key={status}
        aria-pressed={filter === status} onClick={() => { setFilter(status); setPage(1) }} className="scene-button scene-button-sm scene-button-choice">{ingestionStatusLabel(status, isVietnamese)}</button>)}
    </section>
    <JobTable jobs={current.jobs} loading={current.loading} onRefresh={refresh} filter={filter}
      errorNotice={current.error && <IngestionRequestError title={text('Không thể tải danh sách công việc', 'Unable to load jobs')} error={current.error} onRetry={refresh} />} />
    {!current.loading && !current.error && current.total > 0 && <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
      <p className="text-stone-600 dark:text-stone-400">{text('Hiển thị', 'Showing')} {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, current.total)} / {current.total}</p>
      {totalPages > 1 && <nav aria-label={text('Phân trang công việc', 'Job pagination')} className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={page === 1} onClick={() => setPage(value => value - 1)} className="scene-button scene-button-sm scene-button-secondary">{text('Trang trước', 'Previous page')}</button>
        <span>{text('Trang', 'Page')} {page} / {totalPages}</span>
        <button type="button" disabled={page === totalPages} onClick={() => setPage(value => value + 1)} className="scene-button scene-button-sm scene-button-secondary">{text('Trang sau', 'Next page')}</button>
      </nav>}
    </div>}
    <p className="text-xs text-stone-600 dark:text-stone-400">{text('Trạng thái tự cập nhật khi bạn mở trang chi tiết công việc đang xử lý.', 'Status updates automatically when you open the details of a running job.')}</p>
  </main>
}
