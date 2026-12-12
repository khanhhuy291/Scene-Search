import React, { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { SceneCard } from '../components/search/SceneCard'
import { useAuth } from '../context/AuthContext'
import { useDataset } from '../context/DatasetContext'
import { useLanguage } from '../context/LanguageContext'
import { useToast } from '../context/ToastContext'

export const DatasetDetailPage = () => {
  const { datasetId } = useParams()
  const { user, token, isEngineer } = useAuth()
  const { loadSavedDataset, openExport, reopenAsDraft, revision } = useDataset()
  const { isVietnamese } = useLanguage()
  const { addToast } = useToast()
  const navigate = useNavigate()
  const text = (vi, en) => isVietnamese ? vi : en
  const [reload, setReload] = useState(0)
  const [state, setState] = useState({ key: '', dataset: null, loading: true, error: '', status: null })
  const key = `${user?.id}:${token}:${datasetId}`
  const current = state.key === key ? state : { dataset: null, loading: true, error: '' }
  const dataset = current.dataset
  useEffect(() => {
    let active = true
    setState({ key, dataset: null, loading: true, error: '' })
    loadSavedDataset(datasetId).then(value => {
      if (active) setState({ key, dataset: value, loading: false, error: '' })
    }).catch(error => {
      if (active && error.name !== 'AbortError') setState({ key, dataset: null, loading: false, error: error.message, status: error.status })
    })
    return () => { active = false }
  }, [datasetId, key, loadSavedDataset, reload, revision])
  if (current.loading) return <main className="p-8" role="status">{text('Đang tải dataset…', 'Loading dataset…')}</main>
  const buttonClass = 'px-3 py-1.5 border-2 border-black font-mono text-xs font-black uppercase cursor-pointer shadow-[2px_2px_0px_0px_#000]'

  if (!dataset) {
    return <main className="max-w-[1700px] mx-auto px-4 sm:px-8 py-10 space-y-4">
      <h1 className="text-2xl font-black uppercase">{text('Dataset không khả dụng', 'Dataset unavailable')}</h1>
      <p>{text('Dataset không tồn tại, không thuộc tài khoản hoặc chưa thể tải.', 'This dataset does not exist, belongs to another account, or could not be loaded.')}</p>
      {current.error && <p role="alert">{current.error}</p>}
      {current.status !== 404 && <button type="button" onClick={() => setReload(value => value + 1)} className="border border-black px-3 py-2">{text('Thử lại', 'Retry')}</button>}
      <Link to="/datasets" className="inline-block font-bold underline">{text('Về danh sách dataset', 'Back to datasets')}</Link>
    </main>
  }

  const exportDataset = () => {
    try {
      openExport(dataset.id)
    } catch (error) {
      if (error.name !== 'AbortError') addToast(error.message, 'error')
    }
  }

  const editDataset = async () => {
    try {
      await reopenAsDraft(dataset.id)
      navigate('/datasets/draft')
    } catch (error) {
      if (error.name !== 'AbortError') addToast(error.message, 'error')
    }
  }

  const videoCount = new Set(dataset.items.map(item => item.videoId).filter(Boolean)).size
  const statusLabel = dataset.status === 'ready' ? text('Đã lưu', 'Saved')
    : dataset.status === 'exported' ? text('Đã xuất', 'Exported') : text('Bản nháp', 'Draft')

  const queries = (dataset.queryHistory || []).filter(query => query.trim())
  const savedTime = typeof dataset.savedAt === 'string' ? Date.parse(dataset.savedAt) : NaN
  const dateFormat = new Intl.DateTimeFormat(isVietnamese ? 'vi-VN' : 'en-US', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
  })
  const panelClass = 'min-w-0 border-2 border-black bg-white dark:bg-[#1C1A17] p-3 sm:p-4 space-y-3'

  return <main className="max-w-[1700px] mx-auto px-4 sm:px-8 py-6 pb-24 space-y-4">
    <header className="border-b-2 border-black pb-4 flex flex-col lg:flex-row lg:items-end justify-between gap-3">
      <div className="space-y-2 min-w-0">
        <Link to="/datasets" className="text-xs font-mono font-bold underline">{text('Về danh sách dataset', 'Back to datasets')}</Link>
        <h1 className="text-2xl font-black uppercase">{text('Chi tiết dataset', 'Dataset details')}</h1>
      </div>
      <div className="flex flex-wrap gap-2 shrink-0">
        {isEngineer && dataset.createdBy === user.id && <button type="button" onClick={editDataset} className={`${buttonClass} bg-white dark:bg-stone-900`}>{text('Chỉnh sửa bản nháp', 'Edit draft')}</button>}
        <button type="button" onClick={exportDataset} disabled={!dataset.items.length} className={`${buttonClass} bg-[#FF5500] text-black disabled:opacity-40`}>{text('Xuất dataset', 'Export dataset')}</button>
      </div>
    </header>
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <section aria-labelledby="dataset-information-title" className={panelClass}>
        <h2 id="dataset-information-title" className="font-bold uppercase text-xs">{text('Thông tin dataset', 'Dataset information')}</h2>
        <dl className="grid grid-cols-2 xl:grid-cols-4 gap-3 text-xs [overflow-wrap:anywhere]">
          <div>
            <dt className="text-[11px] text-stone-500">{text('Số phân cảnh', 'Moments')}</dt>
            <dd className="mt-1 font-mono font-bold tabular-nums">{dataset.items.length}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-stone-500">{text('Số video', 'Videos')}</dt>
            <dd className="mt-1 font-mono font-bold tabular-nums">{videoCount}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-stone-500">{text('Trạng thái', 'Status')}</dt>
            <dd className="mt-1 font-bold">{statusLabel}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] text-stone-500">{text('Lưu lần cuối', 'Last saved')}</dt>
            <dd className="mt-1">{Number.isFinite(savedTime)
              ? <time dateTime={dataset.savedAt}>{dateFormat.format(savedTime)}</time>
              : text('Chưa ghi nhận', 'Not recorded')}</dd>
          </div>
        </dl>
      </section>
      <section aria-labelledby="dataset-queries-title" className={panelClass}>
        <h2 id="dataset-queries-title" className="font-bold uppercase text-xs">{text('Các truy vấn đã sử dụng', 'Selection queries')}</h2>
        {queries.length > 0 ? <ul className="list-none max-h-40 overflow-y-auto space-y-2">
          {queries.map((query, index) => <li key={`${index}-${query}`} className="border border-stone-300 dark:border-stone-600 bg-[#F7F4EE] dark:bg-stone-800 p-2 space-y-1">
            <span className="block font-mono text-[10px] font-bold uppercase text-stone-500">{text('Truy vấn', 'Query')} {index + 1}</span>
            <p className="text-xs font-medium break-words [overflow-wrap:anywhere]">{query}</p>
          </li>)}
        </ul> : <p className="text-sm text-stone-500">{text('Chưa ghi nhận truy vấn.', 'No queries recorded.')}</p>}
      </section>
    </div>
    <section aria-labelledby="dataset-moments-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black pb-2">
        <h2 id="dataset-moments-title" className="text-sm font-black uppercase">{text('Các phân cảnh đã lưu', 'Saved moments')} ({dataset.items.length})</h2>
        <p className="text-[11px] text-stone-500">{text('Chọn phân cảnh khả dụng để xem lại video.', 'Select an available moment to review its video.')}</p>
      </div>
      {dataset.sourceError && <p role="alert" className="border border-orange-400 bg-orange-50 dark:bg-stone-900 p-3 text-sm">{dataset.sourceError}</p>}
      {dataset.items.some(item => !item.available) && <p role="status" className="border border-orange-400 bg-orange-50 dark:bg-stone-900 p-3 text-sm text-orange-700 dark:text-orange-300">{text('Một số nguồn không còn khả dụng hoặc chưa thể xác minh. Snapshot được giữ nguyên; xem và xuất phụ thuộc nguồn hiện tại.', 'Some sources are unavailable or could not be verified. Saved snapshots are preserved; playback and export depend on source availability.')}</p>}
      {dataset.items.length ? <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
        {dataset.items.map((item, index) => <SceneCard key={item.id} allowSelection={false} scene={{
          ...item, rank: index + 1, description: item.description || '',
          previewUrl: item.previewUrl || item.videoUrl || null, keyframesMatched: 1
        }} />)}
      </div> : <p>{text('Dataset chưa có phân cảnh.', 'This dataset has no moments.')}</p>}
    </section>
  </main>
}
