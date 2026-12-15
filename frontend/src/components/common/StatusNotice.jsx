import React from 'react'
import { AlertTriangle, CheckCircle2, Info, Loader2 } from 'lucide-react'

const noticeStyles = {
  info: 'bg-stone-100 dark:bg-stone-800 border-stone-500 text-stone-800 dark:text-stone-200',
  success: 'bg-emerald-100 dark:bg-emerald-950/50 border-emerald-600 text-emerald-900 dark:text-emerald-300',
  warning: 'bg-amber-100 dark:bg-amber-950/50 border-amber-600 text-amber-900 dark:text-amber-300',
  error: 'bg-red-100 dark:bg-red-950/50 border-red-600 text-red-900 dark:text-red-300'
}

export const StatusNotice = ({ tone = 'info', title, busy = false, children }) => {
  const Icon = busy ? Loader2 : tone === 'success' ? CheckCircle2 : ['error', 'warning'].includes(tone) ? AlertTriangle : Info
  return <div role={tone === 'error' ? 'alert' : 'status'} aria-busy={busy}
    className={`border-2 p-4 shadow-[4px_4px_0px_0px_#000] flex items-start gap-3 ${noticeStyles[tone]}`}>
    <Icon aria-hidden="true" className={`w-4 h-4 shrink-0 mt-0.5 ${busy ? 'animate-spin motion-reduce:animate-none' : ''}`} />
    <div className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
      <p className="font-mono text-xs font-black uppercase">{title}</p>
      {children && <div className="text-xs font-sans leading-relaxed space-y-2">{children}</div>}
    </div>
  </div>
}
