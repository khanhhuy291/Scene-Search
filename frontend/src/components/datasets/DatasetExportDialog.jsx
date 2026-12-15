import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getExportLimits, getSavedDataset, prepareDatasetExport, prepareSavedDatasetExport, startDownload } from '../../api/datasets'
import { useLanguage } from '../../context/LanguageContext'
import { DatasetNotice, DatasetRequestError } from './DatasetNotice'

export const DatasetExportDialog = ({ dataset, token, onClose, onStarted }) => {
  const { isVietnamese } = useLanguage()
  const text = (vi, en) => isVietnamese ? vi : en
  const [saved, setSaved] = useState(null)
  const selectionCount = dataset.serverId ? saved?.item_count : dataset.items.length
  const [keyframes, setKeyframes] = useState(true)
  const [videoMode, setVideoMode] = useState('clips')
  const [limits, setLimits] = useState(null)
  const [reload, setReload] = useState(0)
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [started, setStarted] = useState(false)
  const activeRequest = useRef(null)
  const dialog = useRef(null)

  useEffect(() => {
    const previous = document.activeElement
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialog.current?.focus()
    return () => {
      activeRequest.current?.abort()
      document.body.style.overflow = previousOverflow
      if (previous?.isConnected) previous.focus()
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setLimits(null); setSaved(null); setError(null)
    Promise.all([
      getExportLimits(token, controller.signal),
      dataset.serverId ? getSavedDataset(dataset.serverId, token, controller.signal) : Promise.resolve(null)
    ]).then(([value, detail]) => {
      if (!controller.signal.aborted) { setLimits(value); setSaved(detail); setError(null) }
    }).catch(caught => {
      if (!controller.signal.aborted) setError({ status: caught.status, message: caught.message })
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [reload, token, dataset.serverId])

  const handoff = async (prepared, controller) => {
    await startDownload(prepared.download_id, controller.signal)
    if (controller.signal.aborted) return
    setStarted(true)
    onStarted(prepared)
  }

  const run = async (downloadPartial = false) => {
    if (activeRequest.current) return
    const controller = new AbortController()
    activeRequest.current = controller
    setBusy(true)
    dialog.current?.focus()
    setError(null)
    setStarted(false)
    try {
      if (downloadPartial) {
        await handoff(result, controller)
      } else {
        setResult(null)
        const options = { format: 'zip', include_keyframes: keyframes, video_mode: videoMode }
        const prepared = dataset.serverId
          ? await prepareSavedDatasetExport(dataset.serverId, options, token, controller.signal)
          : await prepareDatasetExport({ ...options, dataset_id: dataset.id,
            items: dataset.items.map(item => ({ point_id: item.id, query: item.query || null }))
          }, token, controller.signal)
        if (controller.signal.aborted) return
        setResult(prepared)
        if (prepared.status === 'completed') await handoff(prepared, controller)
      }
    } catch (caught) {
      if (!controller.signal.aborted) setError({ status: caught.status, message: caught.message })
    } finally {
      if (!controller.signal.aborted) { setBusy(false); activeRequest.current = null }
    }
  }

  const changeOptions = () => {
    setResult(null); setStarted(false); setError(null)
    dialog.current?.focus()
  }
  const videoChoices = [
    { value: 'clips', title: text('Clip theo phân cảnh', 'Selected clips'), description: text('Chỉ các đoạn đã chọn', 'Selected intervals only') },
    { value: 'full', title: text('Video đầy đủ', 'Full videos'), description: text('Toàn bộ video nguồn', 'Full source videos') }
  ]
  const reloadMetadata = () => { setResult(null); setStarted(false); setReload(value => value + 1) }
  const blocked = [401, 403, 404, 409].includes(error?.status)
  const overLimit = limits && selectionCount > limits.max_items
  const downloadExisting = Boolean(['completed', 'partial'].includes(result?.status) && result.download_id && !started && !error)
  const retryLoading = Boolean(error && !limits)
  const primaryLabel = loading ? text('Đang tải…', 'Loading…') : busy ? text('Đang chuẩn bị…', 'Preparing…') : started ? text('Tải lại', 'Download again')
    : error || result?.status === 'failed' ? text('Thử lại', 'Retry')
      : result?.status === 'partial' ? text('Tải phần có sẵn', 'Download available content')
        : text('Tải gói ZIP', 'Download ZIP')

  return createPortal(
    <div className="fixed inset-0 z-[100] bg-black/70 flex items-center justify-center p-4" onClick={onClose}>
      <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby="dataset-export-title" aria-busy={busy || loading} tabIndex={-1}
        onClick={event => event.stopPropagation()}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.stopPropagation(); onClose() }
          if (event.key === 'Tab') {
            const focusable = [...dialog.current.querySelectorAll('button:not(:disabled), input:not(:disabled), summary')]
            const first = focusable[0], last = focusable[focusable.length - 1]
            if (!first) event.preventDefault()
            else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus() }
            else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first?.focus() }
          }
        }}
        className="dataset-dialog scene-panel w-full max-w-xl max-h-[90dvh] overflow-y-auto text-black dark:text-white p-4 sm:p-6 space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-black dark:border-[#2E2A25] pb-3">
          <h2 id="dataset-export-title" className="font-black text-xl uppercase">{text('Tải dataset ZIP', 'Download dataset ZIP')}</h2>
          <button type="button" className="scene-button scene-button-secondary" onClick={onClose}>{text('Đóng', 'Close')}</button>
        </header>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 text-sm">
          <div className="min-w-0">
            <dt className="text-xs text-stone-600 dark:text-stone-300">{text('Truy vấn', 'Query')}</dt>
            <dd className="mt-1 break-words [overflow-wrap:anywhere] font-bold">{saved?.primary_query || dataset.primaryQuery || dataset.queryHistory?.[0] || text('Chưa ghi nhận truy vấn', 'No query recorded')}</dd>
          </div>
          <div>
            <dt className="text-xs text-stone-600 dark:text-stone-300">{text('Số phân cảnh', 'Selected moments')}</dt>
            <dd className="mt-1 font-bold tabular-nums">{selectionCount ?? '…'}</dd>
          </div>
        </dl>
        {loading && <DatasetNotice busy title={text('Đang tải tùy chọn xuất…', 'Loading export options…')} />}
        {!result && <>
          <fieldset disabled={busy || loading} className="space-y-2 text-sm">
            <legend className="mb-2 font-bold">Video</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {videoChoices.map(choice => <label key={choice.value} className={`flex items-start gap-2 border-2 p-3 cursor-pointer transition-colors ${videoMode === choice.value ? 'border-black bg-black text-white shadow-[2px_2px_0px_0px_#FF5500]' : 'border-stone-300 dark:border-stone-600'}`}>
                <input type="radio" name="dataset-video-mode" value={choice.value} checked={videoMode === choice.value} onChange={() => setVideoMode(choice.value)} aria-label={choice.title} aria-describedby={`dataset-video-${choice.value}-description`} className="mt-1 shrink-0 accent-[#FF5500]" />
                <span className="min-w-0 space-y-1">
                  <span className="block font-bold">{choice.title}</span>
                  <span id={`dataset-video-${choice.value}-description`} className={`block text-xs ${videoMode === choice.value ? 'text-stone-200' : 'text-stone-600 dark:text-stone-300'}`}>{choice.description}</span>
                </span>
              </label>)}
            </div>
          </fieldset>
          <label className="flex items-center gap-3 text-sm font-bold cursor-pointer">
            <input type="checkbox" disabled={busy || loading} checked={keyframes} onChange={event => setKeyframes(event.target.checked)} className="shrink-0 accent-[#FF5500]" />
            {text('Kèm ảnh đại diện', 'Attach preview images')}
          </label>
          {limits && <details open={overLimit || undefined} className="text-xs text-stone-600 dark:text-stone-300">
            <summary className="cursor-pointer font-bold">{text('Giới hạn tải', 'Download limits')}</summary>
            <p className="mt-2">{limits.max_items} {text('mục', 'items')} · {Math.floor(limits.max_bytes / 1024 / 1024)} MiB · {limits.encode_duration_s}s {text('video cần mã hoá lại', 'of video requiring re-encoding')}</p>
          </details>}
          {overLimit && <DatasetNotice tone="warning" title={text('Vượt giới hạn số phân cảnh', 'Selection limit exceeded')}><p>{text('Hãy giảm lựa chọn hoặc chia dataset trước khi xuất.', 'Reduce the selection or split the dataset before exporting.')}</p></DatasetNotice>}
        </>}
        {busy && <DatasetNotice busy title={text('Đang chuẩn bị bản xuất…', 'Preparing export…')} />}
        {error && <DatasetRequestError error={error} title={text('Không thể xuất dataset', 'Unable to export dataset')} onRefresh={reloadMetadata} />}
        {result && <DatasetNotice tone={result.status === 'completed' ? 'success' : result.status === 'partial' ? 'warning' : 'error'}
          title={result.status === 'completed' ? (started ? text('Đã bắt đầu tải gói ZIP', 'ZIP download started') : text('Gói ZIP đã sẵn sàng', 'Your ZIP is ready'))
            : result.status === 'partial' ? text('Bản xuất thiếu một phần', 'Partial export') : text('Không xuất được nội dung yêu cầu', 'Export failed')}>
          {result.status === 'completed' ? <>
            {started && <p className="text-stone-600 dark:text-stone-300">{text('Trình duyệt sẽ quản lý việc lưu file.', 'Your browser manages saving the file.')}</p>}
          </> : <>
            <p>{text('Đầy đủ', 'Complete')}: {result.summary.completed_items}/{result.summary.requested_items}
              {result.summary.partial_items > 0 && ` · ${text('Thiếu một phần', 'Partial')}: ${result.summary.partial_items}`}
              {result.summary.missing_items > 0 && ` · ${text('Không khả dụng', 'Missing')}: ${result.summary.missing_items}`}
            </p>
            {result.issues?.length > 0 && <details className="text-xs">
              <summary className="cursor-pointer font-bold">{text('Chi tiết mục thiếu', 'Missing item details')}</summary>
              <ul className="mt-2 max-h-28 overflow-y-auto list-disc pl-4">{result.issues.map((issue, index) => <li key={`${issue.point_id}-${issue.content}-${index}`} className="break-all">{issue.point_id} · {issue.content}: {issue.reason}</li>)}</ul>
            </details>}
            {started && <p className="font-bold">{text('Đã bắt đầu tải phần có sẵn.', 'Available content download started.')}</p>}
          </>}
        </DatasetNotice>}
        <footer className="flex flex-wrap justify-end gap-2 border-t border-stone-300 dark:border-stone-700 pt-4">
          {result && <button type="button" disabled={busy} onClick={changeOptions} className="scene-button scene-button-secondary">{text('Đổi tùy chọn', 'Change options')}</button>}
          <button type="button" disabled={busy || loading || blocked || (!limits && !retryLoading) || overLimit} onClick={() => retryLoading ? reloadMetadata() : run(downloadExisting)} className="scene-button scene-button-primary">{primaryLabel}</button>
        </footer>
      </section>
    </div>, document.body
  )
}
