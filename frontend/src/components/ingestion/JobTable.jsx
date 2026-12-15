import React from 'react'
import { ChevronRight, Inbox, Loader2, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { JobStatusBadge } from './JobStatusBadge'
import { ingestionStageLabel } from './IngestionTelemetry'
import { useLanguage } from '../../context/LanguageContext'

export const JobTable = ({ jobs, loading, onRefresh, filter = 'all', errorNotice }) => {
  const { isVietnamese } = useLanguage()
  const text = (vi, en) => isVietnamese ? vi : en
  const formatDate = value => {
    const parsed = value ? Date.parse(value) : NaN
    return Number.isFinite(parsed) ? new Intl.DateTimeFormat(isVietnamese ? 'vi-VN' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(parsed) : text('Chưa ghi nhận', 'Not recorded')
  }
  return <section className="space-y-4 font-mono">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-black dark:border-[#2E2A25] pb-3">
      <h2 className="text-xs font-black uppercase">{text('Danh sách công việc', 'Ingestion jobs')}</h2>
      <button type="button" onClick={onRefresh} disabled={loading} aria-busy={loading} className="scene-button scene-button-sm scene-button-secondary" aria-label={text('Tải lại công việc', 'Refresh jobs')}>
        <RefreshCw aria-hidden="true" className={`w-3.5 h-3.5 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} />{text('Tải lại', 'Refresh')}
      </button>
    </header>
    {errorNotice || (loading ? <div role="status" aria-busy="true" className="scene-panel p-6 min-h-40 flex items-center justify-center gap-3">
      <Loader2 aria-hidden="true" className="w-5 h-5 text-[#FF5500] animate-spin motion-reduce:animate-none" /><p className="text-xs font-bold uppercase">{text('Đang tải công việc…', 'Loading jobs…')}</p>
    </div> : jobs.length === 0 ? <div role="status" className="scene-panel p-6 sm:p-10 text-center space-y-3">
      <Inbox aria-hidden="true" className="w-8 h-8 mx-auto text-[#FF5500]" />
      <p className="text-xs font-black uppercase">{filter === 'all' ? text('Chưa có công việc tiếp nhận video', 'No ingestion jobs recorded') : text('Không có công việc phù hợp bộ lọc', 'No jobs match this filter')}</p>
      <p className="text-xs font-sans text-stone-600 dark:text-stone-400">{filter === 'all' ? text('Tải video ở phía trên để bắt đầu xử lý.', 'Upload a video above to start processing.') : text('Chọn trạng thái khác hoặc Tất cả để xem danh sách.', 'Choose another status or All to view jobs.')}</p>
    </div> : <table aria-label={text('Công việc tiếp nhận video', 'Video ingestion jobs')} className="scene-panel block w-full text-xs xl:table xl:table-fixed">
      <thead className="hidden xl:table-header-group bg-black text-white text-xs font-black uppercase tracking-wider">
        <tr>{[text('Video', 'Video'), text('Trạng thái', 'Status'), text('Tiến trình', 'Progress'), text('Ngày tạo', 'Created'), text('Thao tác', 'Actions')].map((label, index) => <th key={label} scope="col" className={`px-4 py-3 border-b-2 border-[#FF5500] font-black text-left ${index === 0 ? '' : index === 1 ? 'w-60' : index === 4 ? 'w-28 text-right' : 'w-44'}`}>{label}</th>)}</tr>
      </thead>
      <tbody className="block xl:table-row-group">{jobs.map(job => {
        const reused = job.status === 'completed' && job.result?.duplicate === true
        const video = job.video_path || text('Video chưa có tên', 'Untitled video')
        return <tr key={job.task_id} className="grid grid-cols-2 gap-3 border-t border-stone-300 dark:border-stone-700 first:border-t-0 p-4 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors xl:table-row xl:p-0">
          <td className="col-span-2 min-w-0 xl:px-4 xl:py-4"><p title={video} className="truncate font-sans text-sm font-semibold">{video}</p><p className="text-[10px] text-stone-600 dark:text-stone-400 mt-1">{text('Mã công việc', 'Task')}: {job.task_id.slice(0, 8)}</p></td>
          <td className="col-span-2 xl:px-4 xl:py-4 space-y-1"><JobStatusBadge status={job.status} duplicate={reused} />
            {reused && <p className="text-[10px] text-sky-800 dark:text-sky-300">{text('Tái sử dụng kết quả đã có', 'Existing results reused')}</p>}
            {job.result?.telemetry?.stage && <p className="text-[10px] text-stone-600 dark:text-stone-400">{ingestionStageLabel(job.result.telemetry.stage, isVietnamese)}</p>}
          </td>
          <td className="xl:px-4 xl:py-4">{reused ? <span className="text-[10px] font-bold">{text('Không xử lý lại', 'No reprocessing')}</span> : <div className="space-y-1">
            <span className="text-[10px] font-bold tabular-nums">{job.progress}%</span>
            <div role="progressbar" aria-label={`${text('Tiến trình', 'Progress')}: ${video}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.progress} className="h-2 border border-black dark:border-stone-500 bg-stone-100 dark:bg-stone-800 overflow-hidden"><div className="h-full bg-[#FF5500]" style={{ width: `${job.progress}%` }} /></div>
          </div>}</td>
          <td className="text-[11px] text-stone-600 dark:text-stone-400 xl:px-4 xl:py-4">{formatDate(job.created_at)}</td>
          <td className="col-span-2 text-right xl:px-4 xl:py-4"><Link to={`/ingest/jobs/${encodeURIComponent(job.task_id)}`} className="scene-button scene-button-sm scene-button-primary" aria-label={`${text('Xem công việc', 'Open job')}: ${video}`}>
            {text('Xem', 'View')}<ChevronRight aria-hidden="true" className="w-3 h-3" />
          </Link></td>
        </tr>
      })}</tbody>
    </table>)}
  </section>
}
