import React from 'react'
import { useLanguage } from '../../context/LanguageContext'
import { ingestionStatusLabel } from '../../lib/ingestionStatus'

const styles = {
  reused: 'bg-sky-100 text-sky-950 dark:bg-sky-950 dark:text-sky-200 border-sky-700',
  queued: 'bg-sky-100 text-sky-950 dark:bg-sky-950 dark:text-sky-200 border-sky-700',
  pending: 'bg-stone-100 text-stone-900 dark:bg-stone-800 dark:text-stone-200 border-stone-500',
  processing: 'bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-200 border-amber-600',
  retrying: 'bg-orange-100 text-orange-950 dark:bg-orange-950 dark:text-orange-200 border-orange-600',
  completed: 'bg-emerald-100 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-200 border-emerald-600',
  failed: 'bg-red-100 text-red-950 dark:bg-red-950 dark:text-red-200 border-red-600',
  cancelled: 'bg-stone-200 text-stone-900 dark:bg-stone-800 dark:text-stone-200 border-stone-500'
}

export const JobStatusBadge = ({ status, duplicate = false }) => {
  const { isVietnamese } = useLanguage()
  const label = status === 'completed' && duplicate ? 'reused' : status
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 border font-mono text-[10px] font-black uppercase tracking-wider shadow-[1.5px_1.5px_0px_0px_#000] ${
        styles[label] || styles.pending
      }`}
    >
      <span
        className={`w-1.5 h-1.5 rounded-full bg-current ${
          ['processing', 'retrying'].includes(status) ? 'animate-pulse motion-reduce:animate-none' : ''
        }`}
      />
      {ingestionStatusLabel(label, isVietnamese)}
    </span>
  )
}
