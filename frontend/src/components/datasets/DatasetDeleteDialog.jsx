import React, { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Trash2 } from 'lucide-react'
import { useLanguage } from '../../context/LanguageContext'
import { DatasetNotice, DatasetRequestError } from './DatasetNotice'

export const DatasetDeleteDialog = ({ dataset, onConfirm, onClose, onRefresh, fallbackFocusRef }) => {
  const { isVietnamese } = useLanguage()
  const text = (vi, en) => isVietnamese ? vi : en
  const id = useId()
  const dialog = useRef(null)
  const cancel = useRef(null)
  const pending = useRef(false)
  const mounted = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const stale = [404, 409].includes(error?.status)
  const blocked = [401, 403, 404, 409].includes(error?.status)

  useEffect(() => {
    mounted.current = true
    const previous = document.activeElement
    const fallback = fallbackFocusRef?.current
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    cancel.current?.focus()
    return () => {
      mounted.current = false
      document.body.style.overflow = previousOverflow
      if (previous?.isConnected) previous.focus()
      else if (fallback?.isConnected) fallback.focus()
    }
  }, [fallbackFocusRef])

  const close = () => { if (!pending.current) onClose() }
  const confirm = async () => {
    if (pending.current || blocked) return
    pending.current = true
    setBusy(true)
    setError(null)
    dialog.current?.focus()
    try {
      await onConfirm()
      if (mounted.current) onClose()
    } catch (caught) {
      if (mounted.current && caught.name !== 'AbortError') setError({ status: caught.status })
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4" onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
      <section ref={dialog} role="alertdialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`} aria-busy={busy} tabIndex={-1}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
          if (event.key === 'Tab') {
            const buttons = [...dialog.current.querySelectorAll('button:not(:disabled)')]
            const first = buttons[0], last = buttons[buttons.length - 1]
            if (!first) event.preventDefault()
            else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last.focus() }
            else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first.focus() }
          }
        }}
        className="dataset-dialog scene-panel w-full max-w-md max-h-[90dvh] overflow-y-auto p-5 sm:p-6 text-black dark:text-white space-y-4">
        <header className="flex items-center gap-3 border-b-2 border-black dark:border-[#2E2A25] pb-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center border border-red-600 bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-300"><Trash2 aria-hidden="true" className="h-5 w-5" /></span>
          <h2 id={`${id}-title`} className="text-xl font-black uppercase">{text('Xóa dataset?', 'Delete dataset?')}</h2>
        </header>
        <p id={`${id}-description`} className="text-sm">{text('Bạn có chắc chắn muốn xóa dataset này không?', 'Are you sure you want to delete this dataset?')}</p>
        <div className="p-3 bg-[#F7F4EE] dark:bg-stone-800 border border-black/20 dark:border-stone-700 space-y-2 text-xs">
          <p className="font-bold [overflow-wrap:anywhere]">{dataset.primaryQuery || text('Chưa ghi nhận truy vấn', 'No query recorded')}</p>
          <p>{dataset.itemCount} {text('phân cảnh', 'moments')} · {dataset.videoCount} {text('video', 'videos')}</p>
          <p className="font-mono text-[10px] break-all text-stone-600 dark:text-stone-400">ID: {dataset.id}</p>
        </div>
        {busy && <DatasetNotice busy title={text('Đang xóa dataset…', 'Deleting dataset…')} />}
        {error && <DatasetRequestError title={text('Không thể xóa dataset', 'Unable to delete dataset')} error={error} />}
        <footer className="flex flex-wrap justify-end gap-3 border-t border-stone-300 dark:border-stone-700 pt-4">
          <button ref={cancel} type="button" disabled={busy} onClick={close} className="scene-button scene-button-secondary">{text('Hủy', 'Cancel')}</button>
          {stale ? <button type="button" onClick={onRefresh} className="scene-button scene-button-secondary">{text('Tải lại danh sách', 'Refresh list')}</button>
            : !blocked && <button type="button" disabled={busy} onClick={confirm} className="scene-button scene-button-danger">{busy ? text('Đang xóa…', 'Deleting…') : text('Xóa dataset', 'Delete dataset')}</button>}
        </footer>
      </section>
    </div>, document.body
  )
}
