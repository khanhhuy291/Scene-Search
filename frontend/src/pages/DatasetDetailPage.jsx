import React, { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Film, Loader2, Save, Undo2 } from 'lucide-react'
import { SceneCard } from '../components/search/SceneCard'
import { useAuth } from '../context/AuthContext'
import { useDataset } from '../context/DatasetContext'
import { useLanguage } from '../context/LanguageContext'
import { useToast } from '../context/ToastContext'
import { DatasetNotice, DatasetRequestError } from '../components/datasets/DatasetNotice'

const WORKSPACE_CLASS = 'datasets-workspace max-w-[1700px] mx-auto px-4 sm:px-8 py-6 pb-32 space-y-6 font-sans'
const PANEL_TITLE_CLASS = 'font-mono text-xs font-black uppercase text-black dark:text-white pb-3 border-b-2 border-black dark:border-[#2E2A25]'
const MUTED_CLASS = 'text-stone-600 dark:text-stone-400'

const DatasetHeader = ({ title, backLabel, saving = false, children }) => <header className="border-b-2 border-black dark:border-[#2E2A25] pb-6 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
  <div className="space-y-3 min-w-0">
    <Link to="/datasets" aria-disabled={saving} tabIndex={saving ? -1 : undefined} onClick={event => { if (saving) event.preventDefault() }}
      className={`scene-button scene-button-sm scene-button-secondary ${saving ? 'opacity-40 cursor-not-allowed' : ''}`}>
      <ArrowLeft aria-hidden="true" className="w-3 h-3" />{backLabel}
    </Link>
    <h1 className="text-2xl sm:text-3xl leading-tight font-black uppercase tracking-tight text-black dark:text-white">{title}</h1>
  </div>
  {children && <div className="flex flex-wrap gap-2 shrink-0">{children}</div>}
</header>

export const DatasetDetailPage = () => {
  const { datasetId } = useParams()
  const { user } = useAuth()
  return <DatasetDetail key={`${user?.id}:${user?.role}:${datasetId}`} datasetId={datasetId} />
}

const DatasetDetail = ({ datasetId }) => {
  const { user, token, isEngineer } = useAuth()
  const { loadSavedDataset, openExport, updateDataset, revision } = useDataset()
  const { isVietnamese } = useLanguage()
  const { addToast } = useToast()
  const [params, setParams] = useSearchParams()
  const text = (vi, en) => isVietnamese ? vi : en
  const [reload, setReload] = useState(0)
  const [editor, setEditor] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)
  const [confirmRefresh, setConfirmRefresh] = useState(false)
  const saveRequest = useRef(null)
  const [state, setState] = useState({ key: '', dataset: null, loading: true, error: '', status: null })
  const key = `${user?.id}:${token}:${datasetId}`
  const current = state.key === key ? state : { dataset: null, loading: true, error: '' }
  const canEdit = isEngineer && (current.dataset || editor?.original)?.createdBy === user?.id
  const editing = params.get('edit') === '1' && canEdit
  const dataset = editing && editor ? editor.current : current.dataset
  const changed = editor && (editor.current.items.length !== editor.original.items.length
    || editor.current.items.some((item, index) => item.id !== editor.original.items[index]?.id))
  useEffect(() => () => { saveRequest.current = null }, [])
  useEffect(() => {
    if (!editing) { setEditor(null); setSaveError(null); setConfirmRefresh(false) }
    else if (!editor && current.dataset) setEditor({ original: current.dataset, current: current.dataset })
  }, [editing, editor, current.dataset])
  useEffect(() => {
    let active = true
    setState(previous => ({ key, dataset: previous.key === key ? previous.dataset : null, loading: true, error: '' }))
    loadSavedDataset(datasetId).then(value => {
      if (active) setState({ key, dataset: value, loading: false, error: '' })
    }).catch(error => {
      if (active && error.name !== 'AbortError') setState(previous => ({ ...previous, key, loading: false, error: error.message, status: error.status }))
    })
    return () => { active = false }
  }, [datasetId, key, loadSavedDataset, reload, revision])
  const backLabel = text('Về danh sách dataset', 'Back to datasets')
  if (current.loading && !dataset) return <main className={WORKSPACE_CLASS}>
    <DatasetHeader title={text('Chi tiết dataset', 'Dataset details')} backLabel={backLabel} />
    <div role="status" aria-busy="true" className="scene-panel min-h-40 p-6 flex items-center justify-center gap-3">
      <Loader2 aria-hidden="true" className="w-5 h-5 text-[#FF5500] animate-spin motion-reduce:animate-none" />
      <p className={`font-mono text-xs font-bold uppercase ${MUTED_CLASS}`}>{text('Đang tải dataset…', 'Loading dataset…')}</p>
    </div>
  </main>

  if (!dataset) {
    return <main className={WORKSPACE_CLASS}>
      <DatasetHeader title={text('Dataset không khả dụng', 'Dataset unavailable')} backLabel={backLabel} />
      <DatasetRequestError title={text('Không thể tải dataset', 'Unable to load dataset')} error={{ status: current.status }}
        onRetry={() => setReload(value => value + 1)} onRefresh={() => setReload(value => value + 1)} />
    </main>
  }

  const exportDataset = () => {
    try {
      openExport(dataset.id)
    } catch (error) {
      if (error.name !== 'AbortError') addToast(error.message, 'error')
    }
  }

  const endEditing = () => {
    setEditor(null); setSaveError(null); setConfirmRefresh(false)
    setParams(previous => { const next = new URLSearchParams(previous); next.delete('edit'); return next }, { replace: true })
  }
  const saveChanges = async () => {
    if (!editing || !editor || !changed || !editor.current.items.length || saveRequest.current) return
    const operation = {}
    saveRequest.current = operation
    setSaving(true); setSaveError(null)
    try {
      const saved = await updateDataset(editor.current)
      if (saveRequest.current !== operation) return
      setState(previous => ({ ...previous, dataset: { ...saved, items: saved.items.map(item => {
        const selected = editor.current.items.find(moment => moment.id === item.id)
        return { ...selected, ...item, available: selected?.available ?? item.available,
          thumbnail: selected?.thumbnail || item.thumbnail, previewUrl: selected?.previewUrl || item.previewUrl }
      }) } }))
      endEditing()
      addToast(text('Đã lưu thay đổi dataset.', 'Dataset changes saved.'), 'success')
    } catch (error) {
      if (saveRequest.current === operation && error.name !== 'AbortError') setSaveError({ status: error.status, message: error.message })
    } finally {
      if (saveRequest.current === operation) { saveRequest.current = null; setSaving(false) }
    }
  }
  const removeMoment = scene => {
    if (!editing || saveRequest.current) return
    setEditor(previous => previous ? { ...previous, current: { ...previous.current,
      items: previous.current.items.filter(item => item.id !== scene.id)
    } } : previous)
  }
  const restoreMoment = id => {
    if (!editing || saveRequest.current) return
    setEditor(previous => {
      if (!previous || previous.current.items.some(item => item.id === id)) return previous
      const selected = new Set([...previous.current.items.map(item => item.id), id])
      return { ...previous, current: { ...previous.current,
        items: previous.original.items.filter(item => selected.has(item.id))
      } }
    })
  }
  const selection = editing ? { items: dataset.items, isSelected: id => dataset.items.some(item => item.id === id), onToggle: removeMoment } : null
  const removed = editing && editor ? editor.original.items.filter(item => !dataset.items.some(selected => selected.id === item.id)) : []
  const unavailableCount = dataset.items.filter(item => item.available === false).length

  const videoCount = new Set(dataset.items.map(item => item.videoId).filter(Boolean)).size
  const statusLabel = dataset.status === 'ready' ? text('Đã lưu', 'Saved')
    : dataset.status === 'exported' ? text('Đã xuất', 'Exported') : text('Bản nháp', 'Draft')

  const queries = (dataset.queryHistory || []).filter(query => query.trim())
  const savedTime = typeof dataset.savedAt === 'string' ? Date.parse(dataset.savedAt) : NaN
  const dateFormat = new Intl.DateTimeFormat(isVietnamese ? 'vi-VN' : 'en-US', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
  })
  const panelClass = 'scene-panel min-w-0 p-3 sm:p-4 space-y-3'

  return <main className={WORKSPACE_CLASS}>
    <DatasetHeader title={editing ? text('Chỉnh sửa dữ liệu', 'Edit data') : text('Chi tiết dataset', 'Dataset details')} backLabel={backLabel} saving={saving}>
        {editing ? <>
          <button type="button" onClick={saveChanges} disabled={saving || !changed || !dataset.items.length || [403, 404, 409].includes(saveError?.status)} aria-busy={saving} className="scene-button scene-button-primary">
            {saving ? <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" /> : <Save aria-hidden="true" className="w-3.5 h-3.5" />}
            {saving ? text('Đang lưu…', 'Saving…') : text('Lưu thay đổi', 'Save changes')}
          </button>
          <button type="button" disabled={saving} onClick={endEditing} className="scene-button scene-button-secondary">{text('Hủy', 'Cancel')}</button>
        </> : <>
          {canEdit && <button type="button" onClick={() => setParams(previous => { const next = new URLSearchParams(previous); next.set('edit', '1'); return next }, { replace: true })} className="scene-button scene-button-secondary">{text('Chỉnh sửa dữ liệu', 'Edit data')}</button>}
          <button type="button" onClick={exportDataset} disabled={!dataset.items.length} className="scene-button scene-button-primary">{text('Xuất dataset', 'Export dataset')}</button>
        </>}
    </DatasetHeader>
    {current.error && <DatasetRequestError title={text('Không thể tải lại dataset', 'Unable to refresh dataset')} error={{ status: current.status }}
      onRetry={() => setReload(value => value + 1)} onRefresh={() => editing ? setConfirmRefresh(true) : setReload(value => value + 1)} />}
    {editing && <DatasetNotice title={text('Chỉ lưu khi bạn xác nhận', 'Changes are saved only when you confirm')}>
      <p>{text('Xóa các phân cảnh không cần thiết rồi bấm Lưu thay đổi. Hủy để bỏ chỉnh sửa; Draft hiện tại được giữ nguyên.', 'Remove unwanted moments, then select Save changes. Cancel discards your edits; your current draft stays unchanged.')}</p>
    </DatasetNotice>}
    {saveError && <DatasetRequestError title={text('Không thể lưu thay đổi', 'Unable to save changes')} error={saveError} onRetry={saveChanges} onRefresh={() => setConfirmRefresh(true)} />}
    {confirmRefresh && <DatasetNotice tone="warning" title={text('Bỏ chỉnh sửa và tải dữ liệu mới nhất?', 'Discard edits and load the latest data?')}>
      <p>{text('Chỉnh sửa chưa lưu sẽ bị bỏ. Draft hiện tại vẫn được giữ nguyên.', 'Your unsaved edits will be discarded. Your current draft stays unchanged.')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => { endEditing(); setReload(value => value + 1) }} className="scene-button scene-button-sm scene-button-danger">{text('Bỏ chỉnh sửa và tải lại', 'Discard edits and refresh')}</button>
        <button type="button" onClick={() => setConfirmRefresh(false)} className="scene-button scene-button-sm scene-button-secondary">{text('Tiếp tục chỉnh sửa', 'Keep editing')}</button>
      </div>
    </DatasetNotice>}
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <section aria-labelledby="dataset-information-title" className={panelClass}>
        <h2 id="dataset-information-title" className={PANEL_TITLE_CLASS}>{text('Thông tin dataset', 'Dataset information')}</h2>
        <dl className="grid grid-cols-2 xl:grid-cols-4 gap-3 text-xs [overflow-wrap:anywhere]">
          <div>
            <dt className={`text-[11px] ${MUTED_CLASS}`}>{text('Số phân cảnh', 'Moments')}</dt>
            <dd className="mt-1 font-mono font-bold tabular-nums">{dataset.items.length}</dd>
          </div>
          <div>
            <dt className={`text-[11px] ${MUTED_CLASS}`}>{text('Số video', 'Videos')}</dt>
            <dd className="mt-1 font-mono font-bold tabular-nums">{videoCount}</dd>
          </div>
          <div>
            <dt className={`text-[11px] ${MUTED_CLASS}`}>{text('Trạng thái', 'Status')}</dt>
            <dd className="mt-1 font-bold">{statusLabel}</dd>
          </div>
          <div className="min-w-0">
            <dt className={`text-[11px] ${MUTED_CLASS}`}>{text('Lưu lần cuối', 'Last saved')}</dt>
            <dd className="mt-1">{Number.isFinite(savedTime)
              ? <time dateTime={dataset.savedAt}>{dateFormat.format(savedTime)}</time>
              : text('Chưa ghi nhận', 'Not recorded')}</dd>
          </div>
        </dl>
      </section>
      <section aria-labelledby="dataset-queries-title" className={panelClass}>
        <h2 id="dataset-queries-title" className={PANEL_TITLE_CLASS}>{text('Các truy vấn đã sử dụng', 'Selection queries')}</h2>
        {queries.length > 0 ? <ul className="list-none max-h-40 overflow-y-auto space-y-2">
          {queries.map((query, index) => <li key={`${index}-${query}`} className="border border-stone-300 dark:border-stone-600 bg-[#F7F4EE] dark:bg-stone-800 p-2 space-y-1">
            <span className={`block font-mono text-[10px] font-bold uppercase ${MUTED_CLASS}`}>{text('Truy vấn', 'Query')} {index + 1}</span>
            <p className="text-xs font-medium break-words [overflow-wrap:anywhere]">{query}</p>
          </li>)}
        </ul> : <p className={`text-xs leading-relaxed ${MUTED_CLASS}`}>{text('Chưa ghi nhận truy vấn.', 'No queries recorded.')}</p>}
      </section>
    </div>
    <section aria-labelledby="dataset-moments-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black dark:border-[#2E2A25] pb-2">
        <h2 id="dataset-moments-title" className="font-mono text-xs font-black uppercase">{text('Các phân cảnh đã lưu', 'Saved moments')} ({dataset.items.length})</h2>
        <p className={`text-[11px] ${MUTED_CLASS}`}>{text('Chọn phân cảnh khả dụng để xem lại video.', 'Select an available moment to review its video.')}</p>
      </div>
      {(dataset.sourceError || unavailableCount > 0) && <DatasetNotice tone="warning" title={dataset.sourceError
        ? text('Chưa thể xác minh nguồn', 'Source verification unavailable')
        : text(`${unavailableCount} phân cảnh có nguồn chưa khả dụng`, `${unavailableCount} ${unavailableCount === 1 ? 'moment has an unavailable source' : 'moments have unavailable sources'}`)}>
        <p>{text('Snapshot được giữ nguyên; xem và xuất phụ thuộc nguồn hiện tại.', 'Saved snapshots are preserved; playback and export depend on source availability.')}</p>
      </DatasetNotice>}
      {dataset.items.length ? <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
        {dataset.items.map((item, index) => <SceneCard key={item.id} showRetrievalInfo={false}
          sourceUnavailableLabel={item.available === false ? dataset.sourceError ? text('Chưa xác minh được nguồn', 'Source not verified') : text('Nguồn chưa khả dụng', 'Source unavailable') : null}
          allowSelection={Boolean(editing)} selection={selection} selectionDisabled={saving} scene={{
          ...item, rank: index + 1, description: item.description || '',
          previewUrl: item.previewUrl || item.videoUrl || null
        }} />)}
      </div> : <div role="status" className="scene-panel p-6 sm:p-10 text-center space-y-3">
        <Film aria-hidden="true" className="w-8 h-8 mx-auto text-[#FF5500]" />
        <h3 className={`font-mono text-xs font-black uppercase ${MUTED_CLASS}`}>{editing
          ? text('Cần ít nhất một phân cảnh để lưu', 'Keep at least one moment to save')
          : text('Chưa có phân cảnh đã lưu', 'No saved moments')}</h3>
        <p className={`text-xs leading-relaxed ${MUTED_CLASS}`}>{editing
          ? text('Khôi phục phân cảnh đã xóa hoặc Hủy để bỏ chỉnh sửa.', 'Restore removed moments or Cancel to discard your edits.')
          : text('Dataset chưa có phân cảnh.', 'This dataset has no moments.')}</p>
        {removed.length > 0 && <button type="button" disabled={saving} onClick={() => setEditor(previous => previous ? { ...previous, current: previous.original } : previous)}
          className="scene-button scene-button-secondary"><Undo2 aria-hidden="true" className="w-3.5 h-3.5" />{text('Khôi phục các phân cảnh', 'Restore moments')}</button>}
      </div>}
      {removed.length > 0 && <section aria-label={text('Phân cảnh đã bỏ khỏi bản chỉnh sửa', 'Removed moments')} className="scene-panel p-4 space-y-3">
        <h3 className={PANEL_TITLE_CLASS}>{text('Phân cảnh đã bỏ khỏi bản chỉnh sửa', 'Removed moments')}</h3>
        <ul className="space-y-2">{removed.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="min-w-0 [overflow-wrap:anywhere]">{item.description || item.id} · {item.timestamp}</span>
          <button type="button" disabled={saving} onClick={() => restoreMoment(item.id)} className="scene-button scene-button-sm scene-button-secondary"><Undo2 aria-hidden="true" className="w-3 h-3" />{text('Khôi phục', 'Restore')}</button>
        </li>)}</ul>
      </section>}
    </section>
  </main>
}
