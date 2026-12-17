import React, { useEffect, useId, useRef } from 'react'

export const AdminDialog = ({ title, children, onClose, busy = false, destructive = false }) => {
  const titleId = useId()
  const container = useRef(null)
  const close = useRef(onClose)
  const pending = useRef(busy)
  useEffect(() => { close.current = onClose; pending.current = busy }, [onClose, busy])
  useEffect(() => {
    const previous = document.activeElement
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const element = container.current
    const focusable = () => [...element.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex="0"]')]
    ;(element.querySelector('[data-autofocus]') || focusable()[0] || element).focus()
    const handleKey = event => {
      if (event.key === 'Escape' && !pending.current) { event.preventDefault(); close.current() }
      if (event.key !== 'Tab') return
      const items = focusable()
      const index = items.indexOf(document.activeElement)
      if (!items.length) { event.preventDefault(); element.focus(); return }
      if (event.shiftKey && index <= 0) { event.preventDefault(); items.at(-1).focus() }
      else if (!event.shiftKey && (index === items.length - 1 || index < 0)) { event.preventDefault(); items[0].focus() }
    }
    element.addEventListener('keydown', handleKey)
    return () => {
      element.removeEventListener('keydown', handleKey)
      document.body.style.overflow = overflow
      if (previous?.isConnected) previous.focus()
    }
  }, [])
  return <div className="fixed inset-0 z-[80] bg-black/70 flex items-center justify-center p-4" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <section ref={container} tabIndex={-1} role={destructive ? 'alertdialog' : 'dialog'} aria-modal="true" aria-labelledby={titleId} aria-busy={busy} className="scene-panel w-full max-w-3xl max-h-[85dvh] overflow-y-auto p-4 sm:p-6 space-y-4 font-mono text-xs text-black dark:text-white [overflow-wrap:anywhere]">
      <h2 id={titleId} className="font-black text-base uppercase">{title}</h2>
      {children}
    </section>
  </div>
}
