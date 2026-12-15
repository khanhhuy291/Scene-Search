import { useEffect, useRef, useState } from 'react'

const COPY_FEEDBACK_MS = 2000

export const useClipboard = () => {
  const [copiedId, setCopiedId] = useState(null)
  const [copying, setCopying] = useState(false)
  const [copyError, setCopyError] = useState(false)
  const mounted = useRef(false)
  const timer = useRef(null)
  const pending = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; clearTimeout(timer.current) }
  }, [])
  const copy = async (value, id) => {
    if (pending.current) return
    pending.current = true
    clearTimeout(timer.current)
    setCopiedId(null)
    setCopyError(false)
    setCopying(true)
    try {
      await navigator.clipboard.writeText(value)
      if (mounted.current) {
        setCopiedId(id)
        timer.current = setTimeout(() => setCopiedId(null), COPY_FEEDBACK_MS)
      }
    } catch {
      if (mounted.current) setCopyError(true)
    } finally {
      pending.current = false
      if (mounted.current) setCopying(false)
    }
  }
  return { copiedId, copying, copyError, copy }
}
