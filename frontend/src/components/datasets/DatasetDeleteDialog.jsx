import React, { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Trash2 } from 'lucide-react'
import { useLanguage } from '../../context/LanguageContext'

export const DatasetDeleteDialog = ({ onConfirm, onClose, onRefresh, fallbackFocusRef }) => {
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
  const buttonClass = 'border-2 border-black px-4 py-2 text-xs font-mono font-bold uppercase cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed'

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
    if (pending.current || stale) return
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
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto border-2 border-black bg-[#F7F4EE] dark:bg-stone-900 p-5 sm:p-6 text-black dark:text-white shadow-[6px_6px_0px_0px_#000] space-y-4">
        <header className="flex items-center gap-3 border-b-2 border-black pb-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center border border-black bg-red-100 text-red-700"><Trash2 aria-hidden="true" className="h-5 w-5" /></span>
          <h2 id={`${id}-title`} className="text-xl font-black uppercase">{text('Xóa dataset?', 'Delete dataset?')}</h2>
        </header>
        <p id={`${id}-description`} className="text-sm">{text('Bạn có chắc chắn muốn xóa dataset này không?', 'Are you sure you want to delete this dataset?')}</p>
        {busy && <p role="status" className="text-sm font-bold">{text('Đang xóa dataset…', 'Deleting dataset…')}</p>}
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error.status === 409
          ? text('Dataset đã thay đổi. Hãy tải lại danh sách trước khi xóa.', 'Dataset changed. Refresh the list before deleting.')
          : error.status === 404
            ? text('Dataset không còn khả dụng. Hãy tải lại danh sách.', 'This dataset is no longer available. Refresh the list.')
            : text('Không thể xóa dataset. Hãy thử lại.', 'Unable to delete dataset. Please retry.')}</p>}
        <footer className="flex flex-wrap justify-end gap-3 border-t border-stone-300 dark:border-stone-700 pt-4">
          <button ref={cancel} type="button" disabled={busy} onClick={close} className={`${buttonClass} bg-white dark:bg-stone-800 hover:bg-stone-100 dark:hover:bg-stone-700`}>{text('Hủy', 'Cancel')}</button>
          {stale ? <button type="button" onClick={onRefresh} className={`${buttonClass} bg-white dark:bg-stone-800`}>{text('Tải lại danh sách', 'Refresh list')}</button>
            : <button type="button" disabled={busy} onClick={confirm} className={`${buttonClass} bg-red-600 text-white hover:bg-red-700`}>{busy ? text('Đang xóa…', 'Deleting…') : text('Xóa dataset', 'Delete dataset')}</button>}
        </footer>
      </section>
    </div>, document.body
  )
}
