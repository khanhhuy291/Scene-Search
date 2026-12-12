import React, { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Download, FileStack, FolderKanban, Trash2 } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useDataset } from '../context/DatasetContext'
import { useToast } from '../context/ToastContext'
import { useLanguage } from '../context/LanguageContext'
import { listSavedDatasets } from '../api/datasets'
import { fromServerDataset } from '../context/DatasetContext'
import { DatasetDeleteDialog } from '../components/datasets/DatasetDeleteDialog'

const PAGE_SIZE = 10

const timestamp = (value) => {
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(parsed) ? parsed : null
}

export const MyDatasetsPage = () => {
  const { user, token, isEngineer } = useAuth()
  const { openExport, reopenAsDraft, deleteDataset, deletingId, revision, legacyCandidates, importLegacy, importing, importResults } = useDataset()
  const { addToast } = useToast()
  const navigate = useNavigate()
  const { isVietnamese } = useLanguage()
  const text = (vi, en) => isVietnamese ? vi : en
  const heading = useRef(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [page, setPage] = useState(1)
  const [reload, setReload] = useState(0)
  const [listing, setListing] = useState({ session: '', items: [], total: 0, loading: true, error: '' })
  const session = `${user?.id || ''}:${token || ''}`
  const currentDelete = isEngineer && deleteTarget?.session === session ? deleteTarget.dataset : null
  const current = listing.session === session ? listing : { items: [], total: 0, loading: true, error: '' }
  const totalPages = Math.max(1, Math.ceil(current.total / PAGE_SIZE))
  const currentPage = page
  const startIndex = (page - 1) * PAGE_SIZE
  const visibleDatasets = current.items
  useEffect(() => { setPage(1); setDeleteTarget(null) }, [session])
  useEffect(() => {
    if (!user || !token) return
    const controller = new AbortController()
    setListing({ session, items: [], total: 0, loading: true, error: '' })
    listSavedDatasets(page, token, controller.signal).then(result => {
      if (controller.signal.aborted) return
      const lastPage = Math.max(1, Math.ceil(result.total / PAGE_SIZE))
      if (page > lastPage) { setPage(lastPage); return }
      setListing({ session, items: result.items.map(item => fromServerDataset(item, user.id)), total: result.total, loading: false, error: '' })
    }).catch(error => {
      if (!controller.signal.aborted) setListing({ session, items: [], total: 0, loading: false, error: error.message })
    })
    return () => controller.abort()
  }, [page, token, user, session, revision, reload])
  const dateFormat = new Intl.DateTimeFormat(isVietnamese ? 'vi-VN' : 'en-US', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false
  })

  const runDownload = (datasetId) => {
    try {
      openExport(datasetId)
    } catch (error) {
      addToast(error.message, 'error')
    }
  }

  return (
    <div className="max-w-[1700px] mx-auto px-4 sm:px-8 py-10 space-y-8 animate-fadeIn pb-32 font-sans">
      <div className="border-b-2 border-black pb-6 space-y-1">
        <div className="inline-flex items-center gap-2 px-2.5 py-0.5 bg-white dark:bg-stone-900 border border-black font-mono text-[10px] font-black uppercase text-black dark:text-white shadow-[1.5px_1.5px_0px_0px_#000]">
          <FolderKanban className="w-3 h-3 text-[#FF5500]" />
          <span>{text('KHO LƯU TRỮ DATASET // TRUNG TÂM XUẤT DỮ LIỆU', 'DATASET REPOSITORY // EXPORT CENTER')}</span>
        </div>
        <h1 ref={heading} tabIndex={-1} className="text-3xl sm:text-4xl font-black text-black dark:text-white uppercase tracking-tight">
          {text('TẢI VỀ & XUẤT DATASET', 'DOWNLOAD & EXPORT DATASETS')}
        </h1>
        <p className="text-xs font-mono text-stone-600 dark:text-stone-400">
          {text('Tải dataset dạng ZIP, chọn kèm ảnh và video đã ẩn danh theo nhu cầu.', 'Download a dataset ZIP with the anonymized images and videos you need.')}
        </p>
      </div>

      <div className="space-y-4 font-mono">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b-2 border-black">
          <h2 className="text-xs font-black uppercase text-black dark:text-white">
            {text('DATASET ĐÃ LƯU', 'SAVED DATASETS')} ({current.total})
          </h2>
          <span className="text-[11px] text-stone-500 font-bold break-all">
            {text('TÀI KHOẢN', 'USER')}: {user?.email}
          </span>
        </div>

        {legacyCandidates.length > 0 && <section className="border border-orange-500 bg-orange-50 dark:bg-stone-900 p-4 space-y-3 text-xs">
          <p>{text(`Có ${legacyCandidates.length} dataset cũ trong trình duyệt chưa được nhập vào tài khoản.`, `${legacyCandidates.length} legacy browser datasets can be imported into your account.`)}</p>
          <button type="button" disabled={importing} onClick={importLegacy} className="border border-black bg-white dark:bg-stone-800 px-3 py-2 font-bold disabled:opacity-40">{importing ? text('Đang nhập…', 'Importing…') : text('Nhập dataset cũ vào tài khoản', 'Import legacy datasets')}</button>
        </section>}
        {importResults.length > 0 && <ul aria-live="polite" className="text-xs space-y-2">{importResults.map(result => <li key={result.id} className={result.success ? 'text-green-700 dark:text-green-300' : 'text-red-700 dark:text-red-300'}>{result.label}: {result.success ? text('Đã nhập', 'Imported') : `${text('Không thể nhập', 'Import failed')} — ${result.error}`}</li>)}</ul>}
        {current.loading ? <p role="status">{text('Đang tải dataset…', 'Loading datasets…')}</p> : current.error ? <div role="alert" className="space-y-3">
          <p>{text('Không thể tải danh sách dataset.', 'Unable to load datasets.')} {current.error}</p>
          <button type="button" onClick={() => setReload(value => value + 1)} className="border border-black px-3 py-2">{text('Thử lại', 'Retry')}</button>
        </div> : current.total === 0 ? (
          <div className="p-8 bg-white dark:bg-[#1C1A17] border-2 border-black shadow-[4px_4px_0px_0px_#000] text-center space-y-3">
            <FileStack className="w-8 h-8 mx-auto text-stone-400" />
            <p className="text-xs font-bold uppercase text-stone-600 dark:text-stone-400">
              {text('Tài khoản chưa có dataset đã lưu', 'No saved datasets for this account')}
            </p>
            {isEngineer && (
              <Link
                to="/search"
                className="inline-flex px-5 py-2 bg-black text-white hover:bg-[#FF5500] hover:text-black text-xs font-black uppercase border border-black transition-all shadow-[2px_2px_0px_0px_#000]"
              >
                {text('BẮT ĐẦU TÌM KIẾM', 'START SEARCHING NOW')}
              </Link>
            )}
          </div>
        ) : (
          <table aria-label={text('Danh sách dataset', 'Dataset list')} className="block w-full border-2 border-black bg-white dark:bg-[#1C1A17] text-xs xl:table xl:table-fixed">
            <thead className="hidden xl:table-header-group bg-stone-100 dark:bg-stone-900 text-left">
              <tr>
                <th scope="col" className="px-4 py-3">{text('Truy vấn', 'Query')}</th>
                <th scope="col" className="w-24 px-3 py-3 text-center">Keyframe</th>
                <th scope="col" className="w-20 px-3 py-3 text-center">Video</th>
                <th scope="col" aria-sort="descending" className="w-56 px-4 py-3 text-left">{text('Lưu lần cuối', 'Last saved')} ↓</th>
                <th scope="col" className="w-96 px-4 py-3 text-right">{text('Thao tác', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="block xl:table-row-group">
              {visibleDatasets.map((ds) => {
                const saved = timestamp(ds.savedAt)
                const created = timestamp(ds.createdAt)
                const queryLabel = ds.primaryQuery || text('Chưa ghi nhận truy vấn', 'No query recorded')
                return (
                  <tr key={ds.id} className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-stone-200 dark:border-stone-700 p-4 transition-colors hover:bg-stone-50 dark:hover:bg-stone-800 xl:table-row xl:p-0">
                    <td className="col-span-2 min-w-0 xl:px-4 xl:py-4">
                      <div className="flex min-w-0 items-center gap-2">
                        <Link to={`/datasets/${encodeURIComponent(ds.id)}`} title={queryLabel} className="min-w-0 flex-1 truncate font-bold hover:underline focus-visible:underline">
                          {queryLabel}
                        </Link>
                        {ds.queryCount > 1 && <Link to={`/datasets/${encodeURIComponent(ds.id)}`} aria-label={text(`Xem toàn bộ ${ds.queryCount} truy vấn`, `View all ${ds.queryCount} queries`)} className="shrink-0 border border-stone-300 dark:border-stone-600 px-2 py-0.5 text-[10px] text-stone-600 dark:text-stone-300 hover:underline focus-visible:underline">
                          +{ds.queryCount - 1} {text('truy vấn', 'queries')}
                        </Link>}
                      </div>
                    </td>
                    <td className="tabular-nums xl:px-3 xl:py-4 xl:text-center">
                      <span className="text-stone-500 xl:hidden">Keyframe: </span>{ds.itemCount}
                    </td>
                    <td className="tabular-nums xl:px-3 xl:py-4 xl:text-center">
                      <span className="text-stone-500 xl:hidden">Video: </span>{ds.videoCount}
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
                      <div className="flex flex-nowrap items-center justify-end gap-3">
                        {isEngineer && <button
                          type="button"
                          onClick={async () => {
                            try {
                              await reopenAsDraft(ds.id)
                              navigate('/datasets/draft')
                            } catch (error) {
                              if (error.name !== 'AbortError') addToast(error.message, 'error')
                            }
                          }}
                          className="inline-flex shrink-0 items-center justify-center whitespace-nowrap border border-stone-400 px-3 py-1.5 font-bold hover:bg-stone-100 dark:hover:bg-stone-700 transition-colors cursor-pointer"
                        >
                          {text('Chỉnh sửa', 'Edit draft')}
                        </button>}
                        <button
                          type="button"
                          onClick={() => runDownload(ds.id)}
                          className="inline-flex shrink-0 items-center justify-center whitespace-nowrap gap-1 border border-black bg-black px-3 py-1.5 font-bold text-white hover:bg-[#FF5500] hover:text-black transition-colors cursor-pointer"
                        >
                          <Download className="w-3 h-3" />{text('Xuất', 'Export')}
                        </button>
                        {isEngineer && <button type="button" disabled={Boolean(deletingId)} onClick={() => setDeleteTarget({ session, dataset: ds })} aria-label={text('Xóa dataset', 'Delete dataset')} title={text('Xóa dataset', 'Delete dataset')} className="inline-flex shrink-0 items-center justify-center whitespace-nowrap gap-1 border border-red-300 px-3 py-1.5 font-bold text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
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
          <p className="text-stone-500">{text('Hiển thị', 'Showing')} {startIndex + 1}–{Math.min(startIndex + PAGE_SIZE, current.total)} / {current.total} dataset</p>
          {totalPages > 1 && <nav aria-label={text('Phân trang dataset', 'Dataset pagination')} className="flex flex-wrap items-center gap-3">
            <button type="button" disabled={currentPage === 1 || current.loading} onClick={() => setPage(currentPage - 1)} className="px-3 py-1.5 border border-black bg-white dark:bg-stone-900 font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
              {text('Trang trước', 'Previous page')}
            </button>
            <span aria-live="polite">{text('Trang', 'Page')} {currentPage} / {totalPages}</span>
            <button type="button" disabled={currentPage === totalPages || current.loading} onClick={() => setPage(currentPage + 1)} className="px-3 py-1.5 border border-black bg-white dark:bg-stone-900 font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
              {text('Trang sau', 'Next page')}
            </button>
          </nav>}
        </div>}
      </div>
      {currentDelete && <DatasetDeleteDialog key={currentDelete.id}
        fallbackFocusRef={heading} onClose={() => setDeleteTarget(null)}
        onRefresh={() => { setDeleteTarget(null); setReload(value => value + 1) }}
        onConfirm={async () => {
          await deleteDataset(currentDelete.id, currentDelete.version)
          addToast(text('Đã xóa dataset.', 'Dataset deleted.'), 'success')
        }} />}
    </div>
  )
}
