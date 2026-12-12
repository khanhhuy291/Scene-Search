import React, { useEffect, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { prepareMediaDownload, startDownload } from '../../api/datasets'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'

export const SceneDownload = ({ scene, moment }) => {
  const { token, user } = useAuth()
  const { isVietnamese } = useLanguage()
  const text = (vi, en) => isVietnamese ? vi : en
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [started, setStarted] = useState(false)
  const request = useRef(null)
  const hasInterval = Number.isFinite(moment.startSeconds) && Number.isFinite(moment.endSeconds) && moment.startSeconds >= 0 && moment.endSeconds > moment.startSeconds

  useEffect(() => {
    request.current = null
    setBusy(false)
    setError(false)
    setStarted(false)
    return () => { request.current?.abort() }
  }, [token, user?.id])

  const download = async (kind) => {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError(false)
    setStarted(false)
    try {
      const result = await prepareMediaDownload({ point_id: moment.id, kind }, token, controller.signal)
      if (controller.signal.aborted) return
      if (result.status !== 'completed' || !result.download_id) throw new Error('Requested media is unavailable')
      await startDownload(result.download_id, controller.signal)
      if (!controller.signal.aborted) setStarted(true)
    } catch {
      if (!controller.signal.aborted) setError(true)
    } finally {
      if (!controller.signal.aborted) { setBusy(false); request.current = null }
    }
  }

  return (
    <div className="relative">
      <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)} className="flex items-center gap-1 px-2.5 py-1 bg-stone-800 hover:bg-stone-700 text-white border border-stone-600 text-xs font-mono font-bold uppercase cursor-pointer">
        <Download className="w-3 h-3" />{text('Tải xuống', 'Download')}
      </button>
      {open && <div className="absolute right-0 top-full mt-2 z-50 w-64 max-w-[80vw] p-3 space-y-2 bg-[#F7F4EE] dark:bg-stone-900 text-black dark:text-white border-2 border-black shadow-[4px_4px_0px_0px_#000] text-xs">
        {[
          ['clip', text('Clip phân cảnh đang chọn', 'Selected clip'), !hasInterval || !scene.previewUrl],
          ['full', text('Video đầy đủ đã ẩn danh', 'Full anonymized video'), !scene.previewUrl],
          ['keyframe', text('Ảnh đại diện', 'Representative keyframe'), !(moment.thumbnail || scene.thumbnail)]
        ].map(([kind, label, unavailable]) => <button key={kind} type="button" disabled={busy || unavailable} onClick={() => download(kind)} className="w-full text-left border border-black p-2 font-bold hover:bg-[#FF5500] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed">{label}</button>)}
        {!hasInterval && <p>{text('Không có khoảng thời gian hợp lệ để cắt clip.', 'No valid interval is available for clipping.')}</p>}
        {!scene.previewUrl && <p>{text('Video đã ẩn danh chưa khả dụng.', 'Anonymized video is unavailable.')}</p>}
        {!(moment.thumbnail || scene.thumbnail) && <p>{text('Ảnh đại diện chưa khả dụng.', 'Representative keyframe is unavailable.')}</p>}
        {busy && <p role="status">{text('Đang chuẩn bị…', 'Preparing…')}</p>}
        {error && <p role="alert">{text('Không thể tải nội dung. Hãy thử lại hoặc đăng nhập lại.', 'Unable to download. Please retry or sign in again.')}</p>}
        {started && <p role="status">{text('Đã bắt đầu tải; trình duyệt quản lý việc lưu file.', 'Download started; your browser manages saving the file.')}</p>}
      </div>}
    </div>
  )
}
