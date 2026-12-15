import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Download, FileStack, FolderKanban, Trash2, Loader2 } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { fromServerDataset, useDataset } from '../context/DatasetContext'
import { useToast } from '../context/ToastContext'
import { useLanguage } from '../context/LanguageContext'
import { listSavedDatasets } from '../api/datasets'
import { DatasetDeleteDialog } from '../components/datasets/DatasetDeleteDialog'
import { DatasetNotice, DatasetRequestError } from '../components/datasets/DatasetNotice'
import { DatasetFilters } from '../components/datasets/DatasetFilters'
import { DEFAULT_DATASET_FILTERS, hasDatasetFilters } from '../lib/datasetFilters'

const PAGE_SIZE = 10

const timestamp = (value) => {
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(parsed) ? parsed : null
}

export const MyDatasetsPage = () => {
  const { user, token, isEngineer } = useAuth()
  const { openExport, deleteDataset, deletingId, revision, legacyCandidates, importLegacy, importing, importResults, listState } = useDataset()
  const { addToast } = useToast()
  const navigate = useNavigate()
  const { isVietnamese } = useLanguage()
  const text = (vi, en) => isVietnamese ? vi : en
  const heading = useRef(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [restored] = useState(() => listState.current)
  const [page, setPage] = useState(restored?.page ?? 1)
  const [filters, setFilters] = useState(restored?.filters ?? DEFAULT_DATASET_FILTERS)
  const [filterDraft, setFilterDraft] = useState(restored?.filterDraft ?? DEFAULT_DATASET_FILTERS)
  const [reload, setReload] = useState(0)
  const [listing, setListing] = useState({ requestKey: '', items: [], total: 0, loading: true, error: null })
  const session = `${user?.id || ''}:${token || ''}`
  const requestKey = JSON.stringify([session, page, filters])
  const currentDelete = isEngineer && deleteTarget?.session === session ? deleteTarget.dataset : null
  const current = listing.requestKey === requestKey ? listing : { items: [], total: 0, loading: true, error: null }
  const totalPages = Math.max(1, Math.ceil(current.total / PAGE_SIZE))
  const currentPage = page
  const startIndex = (page - 1) * PAGE_SIZE
  const visibleDatasets = current.items
  const filtered = hasDatasetFilters(filters)
  const sortDirection = filters.sort.endsWith('_asc') ? 'ascending' : 'descending'
  const sortArrow = sortDirection === 'ascending' ? '↑' : '↓'
  useLayoutEffect(() => () => {
    listState.current = { page, filters, filterDraft }
  }, [listState, page, filters, filterDraft])
  useEffect(() => {
    setDeleteTarget(null); setActionError(null)
  }, [session])
  useEffect(() => {
    if (!user || !token) return
    const controller = new AbortController()
    setListing({ requestKey, items: [], total: 0, loading: true, error: null })
    listSavedDatasets(page, token, controller.signal, filters).then(result => {
      if (controller.signal.aborted) return
      const lastPage = Math.max(1, Math.ceil(result.total / PAGE_SIZE))
      if (page > lastPage) { setPage(lastPage); return }
      setListing({ requestKey, items: result.items.map(item => fromServerDataset(item, user.id)), total: result.total, loading: false, error: null })
    }).catch(error => {
      if (!controller.signal.aborted) setListing({ requestKey, items: [], total: 0, loading: false, error: { status: error.status, message: error.message } })
    })
    return () => controller.abort()
  }, [page, token, user, requestKey, revision, reload, filters])
  const dateFormat = new Intl.DateTimeFormat(isVietnamese ? 'vi-VN' : 'en-US', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false
  })

  const runDownload = (datasetId) => {
    setActionError(null)
    try {
      openExport(datasetId)
    } catch (error) {
      setActionError({ title: text('Không thể mở bản xuất', 'Unable to open export'), error })
    }
  }

  const applyFilters = () => {
    const next = { ...filterDraft, query: filterDraft.query.trim() }
    setFilterDraft(next); setFilters(next); setPage(1); setActionError(null)
  }
  const clearFilters = () => {
    setFilterDraft(DEFAULT_DATASET_FILTERS); setFilters(DEFAULT_DATASET_FILTERS); setPage(1); setActionError(null)
  }

  return (
    <div className="datasets-workspace max-w-[1700px] mx-auto px-4 sm:px-8 py-6 space-y-6 animate-fadeIn pb-32 font-sans">
      <div className="border-b-2 border-black dark:border-[#2E2A25] pb-6 space-y-3">
        <div className="inline-flex items-center gap-2 px-2.5 py-1 bg-white dark:bg-[#1A1815] border-2 border-black dark:border-[#2E2A25] font-mono text-[10px] font-black uppercase text-black dark:text-white shadow-[2px_2px_0px_0px_#000]">
          <FolderKanban className="w-3 h-3 text-[#FF5500]" />
          <span>{text('KHO LƯU TRỮ DATASET // TRUNG TÂM XUẤT DỮ LIỆU', 'DATASET REPOSITORY // EXPORT CENTER')}</span>
        </div>
        <h1 ref={heading} tabIndex={-1} className="text-2xl sm:text-3xl leading-tight font-black text-black dark:text-white uppercase tracking-tight">
          {text('DATASET ĐÃ LƯU', 'SAVED DATASETS')}
        </h1>
        <p className="text-xs leading-relaxed text-stone-600 dark:text-stone-400">
          {text('Xem lại các dataset đã lưu hoặc xuất ảnh và video đã ẩn danh.', 'Review saved datasets or export anonymized images and videos.')}
        </p>
      </div>

      <div className="space-y-4 font-mono">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b-2 border-black dark:border-[#2E2A25]">
          <h2 className="text-xs font-black uppercase text-black dark:text-white">
            {filtered ? text('DATASET PHÙ HỢP', 'MATCHING DATASETS') : text('DATASET ĐÃ LƯU', 'SAVED DATASETS')} {!current.error && ` (${current.loading ? '…' : current.total})`}
          </h2>
          <span className="text-[11px] text-stone-600 dark:text-stone-400 font-bold break-all">
            {text('TÀI KHOẢN', 'USER')}: {user?.email}
          </span>
        </div>

        <DatasetFilters draft={filterDraft} onChange={setFilterDraft} onApply={applyFilters} onClear={clearFilters} busy={current.loading} />

        {legacyCandidates.length > 0 && <DatasetNotice title={text('Dataset cũ trên trình duyệt', 'Legacy browser datasets')} busy={importing}>
          <p>{text(`Có ${legacyCandidates.length} dataset cũ chưa được nhập vào tài khoản.`, `${legacyCandidates.length} legacy datasets can be imported into your account.`)}</p>
          <button type="button" disabled={importing} aria-busy={importing} onClick={importLegacy} className="scene-button scene-button-sm scene-button-secondary">{importing ? text('Đang nhập…', 'Importing…') : text('Nhập dataset cũ', 'Import legacy datasets')}</button>
        </DatasetNotice>}
        {importResults.length > 0 && <ul className="space-y-3">{importResults.map(result => <li key={result.id}>
          {result.success
            ? <DatasetNotice tone="success" title={text('Đã nhập dataset', 'Dataset imported')}><p>{result.label}</p></DatasetNotice>
            : <DatasetRequestError title={`${text('Không thể nhập', 'Import failed')}: ${result.label}`} error={result} />}
        </li>)}</ul>}
        {actionError && <DatasetRequestError title={actionError.title} error={actionError.error} onRefresh={() => { setActionError(null); setReload(value => value + 1) }} />}
        {current.loading ? <div className="scene-panel min-h-40 p-6 flex items-center justify-center gap-3 text-stone-700 dark:text-stone-300" role="status" aria-busy="true">
          <Loader2 aria-hidden="true" className="w-5 h-5 animate-spin motion-reduce:animate-none text-[#FF5500]" />
          <p className="text-xs font-bold uppercase">{text('Đang tải dataset…', 'Loading datasets…')}</p>
        </div> : current.error ? <DatasetRequestError title={text('Không thể tải danh sách dataset', 'Unable to load datasets')}
          error={current.error} onRetry={() => setReload(value => value + 1)} onRefresh={() => setReload(value => value + 1)} /> : current.total === 0 ? (
          <div className="scene-panel p-8 text-center space-y-3">
            <FileStack aria-hidden="true" className="w-8 h-8 mx-auto text-[#FF5500]" />
            <p className="text-xs font-bold uppercase text-stone-600 dark:text-stone-400">
              {filtered ? text('Không có dataset phù hợp', 'No matching datasets') : text('Tài khoản chưa có dataset đã lưu', 'No saved datasets for this account')}
            </p>
            {filtered ? <button type="button" onClick={clearFilters} className="scene-button scene-button-secondary">{text('Xóa bộ lọc', 'Clear filters')}</button> : isEngineer && (
              <Link
                to="/search"
                className="scene-button scene-button-primary"
              >
                {text('BẮT ĐẦU TÌM KIẾM', 'START SEARCHING NOW')}
              </Link>
            )}
          </div>
        ) : (
          <table aria-label={text('Danh sách dataset', 'Dataset list')} className="scene-panel block w-full text-xs xl:table xl:table-fixed">
            <thead className="hidden xl:table-header-group bg-black text-white text-xs uppercase tracking-wider">
              <tr>
                <th scope="col" className="px-4 py-3 font-black whitespace-nowrap border-b-2 border-[#FF5500] text-left">{text('Truy vấn', 'Query')}</th>
                <th scope="col" aria-sort={filters.sort.startsWith('moments_') ? sortDirection : undefined} className="w-40 px-3 py-3 font-black whitespace-nowrap border-b-2 border-[#FF5500] text-center">{text('Phân cảnh', 'Selected moments')}{filters.sort.startsWith('moments_') && ` ${sortArrow}`}</th>
                <th scope="col" className="w-24 px-3 py-3 font-black whitespace-nowrap border-b-2 border-[#FF5500] text-center">{text('Video', 'Videos')}</th>
                <th scope="col" aria-sort={filters.sort.startsWith('saved_') ? sortDirection : undefined} className="w-56 px-4 py-3 font-black whitespace-nowrap border-b-2 border-[#FF5500] text-left">{text('Lưu lần cuối', 'Last saved')}{filters.sort.startsWith('saved_') && ` ${sortArrow}`}</th>
                <th scope="col" className="w-80 px-4 py-3 font-black whitespace-nowrap border-b-2 border-[#FF5500] text-right">{text('Thao tác', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="block xl:table-row-group">
              {visibleDatasets.map((ds) => {
                const saved = timestamp(ds.savedAt)
                const created = timestamp(ds.createdAt)
                const queryLabel = ds.primaryQuery || text('Chưa ghi nhận truy vấn', 'No query recorded')
                return (
                  <tr key={ds.id} className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-stone-300 dark:border-stone-700 first:border-t-0 p-4 transition-colors hover:bg-stone-50 dark:hover:bg-stone-800 xl:table-row xl:p-0">
                    <td className="col-span-2 min-w-0 xl:px-4 xl:py-4">
                      <div className="flex min-w-0 items-center gap-2">
                        <Link to={`/datasets/${encodeURIComponent(ds.id)}`} title={queryLabel} className="min-w-0 flex-1 truncate font-sans text-sm font-semibold text-stone-800 dark:text-stone-200 hover:underline focus-visible:underline">
                          {queryLabel}
                        </Link>
                        {ds.queryCount > 1 && <Link to={`/datasets/${encodeURIComponent(ds.id)}`} aria-label={text(`Xem toàn bộ ${ds.queryCount} truy vấn`, `View all ${ds.queryCount} queries`)} className="shrink-0 border border-stone-300 dark:border-stone-600 px-2 py-0.5 text-[10px] text-stone-600 dark:text-stone-300 hover:underline focus-visible:underline">
                          +{ds.queryCount - 1} {text('truy vấn', 'queries')}
                        </Link>}
                      </div>
                    </td>
                    <td className="tabular-nums font-bold text-black dark:text-white xl:px-3 xl:py-4 xl:text-center">
                      <span className="text-stone-600 dark:text-stone-400 xl:hidden">{text('Phân cảnh: ', 'Selected moments: ')}</span>{ds.itemCount}
                    </td>
                    <td className="tabular-nums font-bold text-black dark:text-white xl:px-3 xl:py-4 xl:text-center">
                      <span className="text-stone-600 dark:text-stone-400 xl:hidden">Video: </span>{ds.videoCount}
                    </td>
                    <td className="col-span-2 text-stone-600 dark:text-stone-400 xl:px-4 xl:py-4 xl:whitespace-nowrap">
                      <span className="xl:hidden">{text('Lưu lần cuối: ', 'Last saved: ')}</span>
                      {saved !== null ? (
                        <time dateTime={ds.savedAt}>{dateFormat.format(saved)}</time>
                      ) : (
                        <span tabIndex={created !== null ? 0 : undefined} title={created !== null ? `${text('Ngày tạo', 'Created')}: ${dateFormat.format(created)}` : undefined}>
                          {text('Chưa ghi nhận', 'Not recorded')}
                        </span>
                      )}
                    </td>
                    <td className="col-span-2 text-right xl:px-4 xl:py-4">
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {isEngineer && <button
                          type="button"
                          onClick={() => navigate(`/datasets/${encodeURIComponent(ds.id)}?edit=1`)}
                          disabled={Boolean(deletingId)}
                          aria-label={`${text('Chỉnh sửa dữ liệu', 'Edit data')}: ${queryLabel}`}
                          className="scene-button scene-button-sm scene-button-secondary"
                        >
                          {text('Chỉnh sửa dữ liệu', 'Edit data')}
                        </button>}
                        <button
                          type="button"
                          onClick={() => runDownload(ds.id)}
                          disabled={Boolean(deletingId)}
                          aria-label={`${text('Xuất dataset', 'Export dataset')}: ${queryLabel}`}
                          className="scene-button scene-button-sm scene-button-primary"
                        >
                          <Download className="w-3 h-3" />{text('Xuất', 'Export')}
                        </button>
                        {isEngineer && <button type="button" disabled={Boolean(deletingId)} onClick={() => setDeleteTarget({ session, dataset: ds })} aria-label={`${text('Xóa dataset', 'Delete dataset')}: ${queryLabel}`} title={text('Xóa dataset', 'Delete dataset')} className="scene-button scene-button-sm scene-button-danger">
                          <Trash2 aria-hidden="true" className="h-3 w-3" />
                          <span>{deletingId === ds.id ? text('Đang xóa…', 'Deleting…') : text('Xóa', 'Delete')}</span>
                        </button>}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {!current.loading && !current.error && current.total > 0 && <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between text-xs">
          <p className="text-stone-600 dark:text-stone-400">{text('Hiển thị', 'Showing')} {startIndex + 1}–{Math.min(startIndex + PAGE_SIZE, current.total)} / {current.total} {text('dataset', current.total === 1 ? 'dataset' : 'datasets')}</p>
          {totalPages > 1 && <nav aria-label={text('Phân trang dataset', 'Dataset pagination')} className="flex flex-wrap items-center gap-3">
            <button type="button" disabled={currentPage === 1 || current.loading} onClick={() => setPage(currentPage - 1)} className="scene-button scene-button-sm scene-button-secondary">
              {text('Trang trước', 'Previous page')}
            </button>
            <span aria-live="polite">{text('Trang', 'Page')} {currentPage} / {totalPages}</span>
            <button type="button" disabled={currentPage === totalPages || current.loading} onClick={() => setPage(currentPage + 1)} className="scene-button scene-button-sm scene-button-secondary">
              {text('Trang sau', 'Next page')}
            </button>
          </nav>}
        </div>}
      </div>
      {currentDelete && <DatasetDeleteDialog key={currentDelete.id}
        dataset={currentDelete} fallbackFocusRef={heading} onClose={() => setDeleteTarget(null)}
        onRefresh={() => { setDeleteTarget(null); setReload(value => value + 1) }}
        onConfirm={async () => {
          await deleteDataset(currentDelete.id, currentDelete.version)
          addToast(text('Đã xóa dataset.', 'Dataset deleted.'), 'success')
        }} />}
    </div>
  )
}
