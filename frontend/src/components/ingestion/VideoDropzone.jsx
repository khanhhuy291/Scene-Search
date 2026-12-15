import React, { useRef, useState } from 'react'
import { useLanguage } from '../../context/LanguageContext'
import { FileVideo, UploadCloud, X } from 'lucide-react'
import { StatusNotice } from '../common/StatusNotice'

const MAX_BYTES = 500 * 1024 * 1024
const ALLOWED = ['mp4', 'mov', 'mkv', 'webm']

export const VideoDropzone = ({ onUpload, uploading, uploadProgress, disabled = false, errorNotice, onFileChange }) => {
  const { isVietnamese } = useLanguage()
  const text = (vi, en) => isVietnamese ? vi : en
  const input = useRef(null)
  const [file, setFile] = useState(null)
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const blocked = uploading || disabled
  const select = candidate => {
    if (blocked || !candidate) return
    setError(''); setFile(null); onFileChange?.()
    const extension = candidate.name.split('.').pop()?.toLowerCase()
    if (!ALLOWED.includes(extension)) { setError(text('Chọn định dạng MP4, MOV, MKV hoặc WEBM.', 'Choose MP4, MOV, MKV or WEBM format.')); return }
    if (candidate.size > MAX_BYTES) { setError(text('Video vượt quá giới hạn 500 MB.', 'The video exceeds the 500 MB limit.')); return }
    if (candidate.size === 0) { setError(text('Tệp đã chọn đang rỗng.', 'The selected file is empty.')); return }
    setFile(candidate)
  }
  const choose = () => { if (!blocked) input.current?.click() }
  const progress = Math.max(0, Math.min(100, uploadProgress || 0))
  return <section className="scene-panel p-4 sm:p-6 space-y-4">
    <header className="border-b-2 border-black dark:border-[#2E2A25] pb-3 space-y-2">
      <h2 className="font-mono text-xs font-black uppercase">{text('Tải video mới', 'Upload a new video')}</h2>
      <p className="text-xs text-stone-600 dark:text-stone-400">{text('Tải video để xử lý quyền riêng tư và đưa phân cảnh vào tìm kiếm.', 'Upload video for privacy processing and scene search.')}</p>
      <p id="ingestion-file-requirements" className="font-mono text-[11px] font-bold text-stone-600 dark:text-stone-400">MP4, MOV, MKV, WEBM · {text('Tối đa', 'Maximum')} 500 MB</p>
    </header>
    <div role="button" tabIndex={blocked ? -1 : 0} aria-disabled={blocked} aria-label={text('Chọn video', 'Choose video')} aria-describedby="ingestion-file-requirements"
      onClick={choose} onKeyDown={event => { if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) { event.preventDefault(); choose() } }}
      onDragOver={event => { event.preventDefault(); if (!blocked) setDragging(true) }} onDragLeave={() => setDragging(false)}
      onDrop={event => { event.preventDefault(); setDragging(false); if (!blocked) select(event.dataTransfer.files[0]) }}
      className={`border-2 border-dashed p-4 sm:p-8 text-center transition-colors ${blocked ? 'border-stone-400 dark:border-stone-600 bg-stone-100 dark:bg-stone-900 cursor-not-allowed' : dragging ? 'border-[#FF5500] bg-orange-50 dark:bg-stone-800 cursor-pointer' : 'border-black dark:border-stone-500 bg-[#F7F4EE] dark:bg-stone-800 hover:border-[#FF5500] cursor-pointer'}`}>
      <input ref={input} type="file" disabled={blocked} accept="video/mp4,video/quicktime,video/x-matroska,video/webm" className="hidden"
        onClick={event => event.stopPropagation()}
        onChange={event => { select(event.target.files[0]); event.target.value = '' }} />
      {file ? <div className="flex items-center justify-between gap-3 min-w-0">
        <div className="flex items-center gap-3 min-w-0">
          <FileVideo aria-hidden="true" className="w-6 h-6 text-[#FF5500] shrink-0" />
          <div className="min-w-0 text-left"><p title={file.name} className="font-mono font-bold text-xs truncate">{file.name}</p><p className="text-[11px] text-stone-600 dark:text-stone-400">{(file.size / 1024 / 1024).toFixed(1)} MB</p></div>
        </div>
        <button type="button" disabled={blocked} onClick={event => { event.stopPropagation(); setFile(null); setError(''); onFileChange?.() }}
          className="scene-button scene-button-sm scene-button-danger shrink-0" aria-label={text('Bỏ tệp đã chọn', 'Remove file')}><X aria-hidden="true" className="w-3.5 h-3.5" /></button>
      </div> : <div className="space-y-3">
        <UploadCloud aria-hidden="true" className="w-9 h-9 mx-auto text-[#FF5500]" />
        <p className="font-mono text-xs font-black uppercase">{disabled ? text('Kiểm tra trạng thái xử lý trước khi chọn video', 'Check processing readiness before choosing a video') : text('Kéo video vào đây hoặc bấm để chọn', 'Drop a video here or click to browse')}</p>
      </div>}
    </div>
    {error && <StatusNotice tone="error" title={text('Tệp chưa hợp lệ', 'Invalid file')}><p>{error}</p></StatusNotice>}
    {errorNotice}
    {uploading && <div role="status" aria-busy="true" className="space-y-2 text-xs font-mono">
      <p>{progress >= 100 ? text('Đang tạo công việc xử lý…', 'Creating the processing job…') : text('Đang tải video…', 'Uploading video…')} {progress}%</p>
      <div role="progressbar" aria-label={text('Tiến trình tải video', 'Video upload progress')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="h-3 border border-black dark:border-stone-500 bg-stone-100 dark:bg-stone-800 overflow-hidden"><div className="h-full bg-[#FF5500]" style={{ width: `${progress}%` }} /></div>
    </div>}
    <div className="flex justify-end"><button type="button" disabled={!file || blocked} aria-busy={uploading} onClick={() => onUpload(file)} className="scene-button scene-button-primary">
      {uploading ? text('Đang tải…', 'Uploading…') : text('Tải lên và xử lý video', 'Upload & process video')}
    </button></div>
  </section>
}
