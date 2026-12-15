import React from 'react'
import { Filter, RotateCcw } from 'lucide-react'
import { useLanguage } from '../../context/LanguageContext'
import { MAX_DATASET_QUERY_LENGTH } from '../../lib/datasetFilters'
import { DatasetNotice } from './DatasetNotice'

const inputClass = 'w-full min-w-0 border-2 border-black/60 dark:border-stone-700 bg-white dark:bg-stone-800 text-black dark:text-white dark:[color-scheme:dark] px-3 py-2 text-xs font-sans font-normal normal-case tracking-normal'
const labelClass = 'block space-y-2 text-[10px] font-mono font-black uppercase tracking-wider text-stone-600 dark:text-stone-400'

export const DatasetFilters = ({ draft, onChange, onApply, onClear, busy }) => {
  const { isVietnamese } = useLanguage()
  const text = (vi, en) => isVietnamese ? vi : en
  const invalidRange = draft.savedFrom && draft.savedTo && draft.savedFrom > draft.savedTo
  const change = (key, value) => onChange(previous => ({ ...previous, [key]: value }))
  return <form aria-label={text('Bộ lọc dataset', 'Dataset filters')} onSubmit={event => {
    event.preventDefault()
    if (!busy && !invalidRange && event.currentTarget.reportValidity()) onApply()
  }} className="scene-panel p-4 space-y-3 bg-[#F7F4EE] dark:bg-[#1A1815]">
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_11rem_11rem_auto] gap-4 items-end">
      <label className={`${labelClass} sm:col-span-2 xl:col-span-1`}>{text('Tìm trong lịch sử truy vấn', 'Search query history')}
        <input type="search" value={draft.query} maxLength={MAX_DATASET_QUERY_LENGTH} onChange={event => change('query', event.target.value)}
          placeholder={text('Nhập nội dung truy vấn…', 'Enter query text…')} className={inputClass} />
      </label>
      <label className={labelClass}>{text('Ngày lưu từ', 'Saved from')}
        <input type="date" value={draft.savedFrom} min="0001-01-01" max={draft.savedTo || '9999-12-30'} onChange={event => change('savedFrom', event.target.value)} className={inputClass} />
      </label>
      <label className={labelClass}>{text('Ngày lưu đến', 'Saved through')}
        <input type="date" value={draft.savedTo} min={draft.savedFrom || '0001-01-01'} max="9999-12-30" onChange={event => change('savedTo', event.target.value)} className={inputClass} />
      </label>
      <div className="flex flex-wrap gap-2 sm:col-span-2 xl:col-span-1">
        <button type="submit" disabled={busy || Boolean(invalidRange)} className="scene-button scene-button-primary"><Filter aria-hidden="true" className="w-3.5 h-3.5" />{text('Áp dụng bộ lọc', 'Apply filters')}</button>
        <button type="button" disabled={busy} onClick={onClear} className="scene-button scene-button-secondary"><RotateCcw aria-hidden="true" className="w-3.5 h-3.5" />{text('Xóa bộ lọc', 'Clear filters')}</button>
      </div>
    </div>
    {invalidRange && <DatasetNotice tone="error" title={text('Khoảng ngày chưa hợp lệ', 'Invalid date range')}><p>{text('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.', 'The start date must be on or before the end date.')}</p></DatasetNotice>}
  </form>
}
