import React, { useState, useEffect, useCallback, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Activity,
  Search,
  RefreshCw,
  Trash2,
  ChevronDown,
  ChevronUp,
  Flame,
  Copy,
  Check,
  Zap
} from 'lucide-react'
import { getSystemTraces, clearSystemTraces } from '../../api/admin'
import { useAuth } from '../../context/AuthContext'
import { useClipboard } from '../../hooks/useClipboard'
import { StatusNotice } from '../common/StatusNotice'
import { AdminRequestError } from './AdminRequestError'
import { AdminDialog } from './AdminDialog'

const PAGE_SIZE = 20
const POLL_INTERVAL_MS = 3000
const SEARCH_DELAY_MS = 300

const CATEGORY_CONFIG = {
  storage: { label: 'STORAGE', color: '#06B6D4', bg: 'bg-cyan-500/10 text-cyan-600 border-cyan-500/30' },
  ranking: { label: 'RANKING & EVIDENCE', color: '#FF5500', bg: 'bg-orange-500/10 text-orange-600 border-orange-500/30' },
  parser: {
    label: 'PARSER',
    color: '#3B82F6',
    bg: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30'
  },
  llm: {
    label: 'LLM GUARD & HyDE',
    color: '#F59E0B',
    bg: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30'
  },
  embedding: {
    label: 'VLM EMBEDDING',
    color: '#10B981',
    bg: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
  },
  vectordb: {
    label: 'QDRANT HNSW',
    color: '#8B5CF6',
    bg: 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/30'
  },
  rerank: {
    label: 'CROSS-RERANKER',
    color: '#FF5500',
    bg: 'bg-[#FF5500]/10 text-[#FF5500] border-[#FF5500]/30'
  },
  cache: {
    label: 'STORAGE & CACHE',
    color: '#06B6D4',
    bg: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border-cyan-500/30'
  },
  chat: {
    label: 'VLM SYNTHESIS',
    color: '#EC4899',
    bg: 'bg-pink-500/10 text-pink-600 dark:text-pink-400 border-pink-500/30'
  }
}

export const TraceExplorer = ({ refreshKey = 0 }) => {
  const { token } = useAuth()
  const { copy, copiedId, copying, copyError } = useClipboard()
  const [data, setData] = useState({ stats: null, traces: [] })
  const inFlight = useRef(null)
  const [updatedAt, setUpdatedAt] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [filterType, setFilterType] = useState('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [expandedId, setExpandedId] = useState(null)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [clearError, setClearError] = useState(null)
  const clearPending = useRef(false)
  const session = useRef(0)
  useEffect(() => {
    if (searchQuery.trim() === query) return
    const timer = setTimeout(() => { setQuery(searchQuery.trim()); setPage(1) }, SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [searchQuery, query])
  useEffect(() => {
    setData({ stats: null, traces: [] })
    setError(null)
    setConfirmClear(false)
    setUpdatedAt(null)
    session.current += 1
    return () => { session.current += 1 }
  }, [token])

  const fetchTraces = useCallback(async () => {
    if (inFlight.current || clearPending.current) return false
    if (!token) {
      setError({ status: 401 })
      setLoading(false)
      return false
    }
    const controller = new AbortController()
    inFlight.current = controller
    setLoading(true)
    try {
      const res = await getSystemTraces(token, {
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
        q: query,
        traceType: filterType === 'ALL' ? undefined : filterType.toLowerCase(),
        signal: controller.signal
      })
      if (!controller.signal.aborted) {
        const lastPage = Math.max(1, Math.ceil(res.total / PAGE_SIZE))
        if (page > lastPage) { setPage(lastPage); return }
        setData(res)
        setUpdatedAt(new Date())
        setError(null)
      }
      return true
    } catch (err) {
      if (!controller.signal.aborted) setError(err)
      return ![401, 403].includes(err.status)
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null
        setLoading(false)
      }
    }
  }, [token, filterType, query, page])

  useEffect(() => {
    let disposed = false
    let timer
    const poll = async () => {
      const retry = document.visibilityState === 'hidden' ? true : await fetchTraces()
      if (!disposed && autoRefresh && retry) timer = setTimeout(poll, POLL_INTERVAL_MS)
    }
    if (!clearing) poll()
    return () => {
      disposed = true
      clearTimeout(timer)
      inFlight.current?.abort()
      inFlight.current = null
    }
  }, [autoRefresh, fetchTraces, refreshKey, clearing])

  const handleClear = async () => {
    if (clearPending.current) return
    clearPending.current = true
    const currentSession = session.current
    setClearing(true)
    setClearError(null)
    inFlight.current?.abort()
    inFlight.current = null
    try {
      await clearSystemTraces(token)
      if (currentSession !== session.current) return
      setConfirmClear(false)
      setData({ stats: null, traces: [] })
      setPage(1)
    } catch (err) {
      if (currentSession === session.current) setClearError(err)
    } finally {
      clearPending.current = false
      if (currentSession === session.current) setClearing(false)
    }
  }

  const filteredTraces = data.traces || []
  const totalPages = Math.max(1, Math.ceil((data.total || 0) / PAGE_SIZE))
  const format = value => typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—'

  const stats = data.stats || {
    total_traces: '—',
    avg_latency_ms: '—',
    p50_latency_ms: '—',
    p95_latency_ms: '—',
    error_rate_pct: '—'
  }

  return (
    <div className="space-y-6 font-mono animate-fadeIn [overflow-wrap:anywhere]">
      {error && <AdminRequestError error={error} onRetry={fetchTraces} stale={Boolean(data.stats)} />}
      {copyError && <StatusNotice tone="error" title="Could not copy">Clipboard access was denied or unavailable. Try again.</StatusNotice>}
      {loading && !data.stats && <StatusNotice busy title="Loading traces" />}
      {/* Top Banner & Observability KPIs */}
      <div className="scene-panel p-4 sm:p-6 space-y-6 min-w-0">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b-2 border-black">
          <div className="space-y-1 min-w-0">
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 bg-[#FF5500] text-black text-[10px] font-black uppercase border border-black shadow-[1.5px_1.5px_0px_0px_#000]">
              <Flame className="w-3 h-3" />
              <span>APM & TRACE WATERFALL ENGINE</span>
            </div>
            <h2 className="text-xl font-black uppercase tracking-tight text-black dark:text-white">
              PIPELINE TRACES & LATENCY
            </h2>
            <p className="text-xs text-stone-600 dark:text-stone-400 font-sans">
              Measured stages from Search and Chatbot. Statistics cover the entire RAM buffer.
            </p>
            {updatedAt && <p className="text-[10px] text-stone-600 dark:text-stone-300">Last successful update: {updatedAt.toLocaleTimeString()}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <button
              type="button"
              aria-label="Toggle automatic refresh"
              aria-pressed={autoRefresh}
              onClick={() => setAutoRefresh(!autoRefresh)}
              className="scene-button scene-button-choice scene-button-sm"
            >
              <Activity className={`w-3.5 h-3.5 ${autoRefresh ? 'animate-pulse' : ''}`} />
              <span>{error ? 'CONNECTION UNAVAILABLE' : loading ? 'UPDATING…' : autoRefresh ? 'AUTO REFRESH (3S)' : 'PAUSED'}</span>
            </button>

            <button
              type="button"
              disabled={loading || clearing}
              onClick={fetchTraces}
              className="scene-button scene-button-secondary scene-button-sm"
              aria-label="Refresh traces" title="Refresh traces"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              disabled={clearing || !data.stats}
              onClick={() => { setClearError(null); setConfirmClear(true) }}
              className="scene-button scene-button-danger scene-button-sm"
              aria-label="Clear trace buffer" title="Clear trace buffer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* 4 KPI Metrics Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="p-4 bg-[#F7F4EE] dark:bg-stone-900 border-2 border-black shadow-[3px_3px_0px_0px_#000]">
            <span className="text-[10px] font-black uppercase text-stone-600 dark:text-stone-400">TRACES IN RAM</span>
            <div className="flex flex-wrap items-baseline gap-2 mt-1">
              <span className="text-3xl font-black text-black dark:text-white">{format(stats.total_traces)}</span>
              <span className="text-[10px] text-stone-600 dark:text-stone-400">/ 100 max</span>
            </div>
          </div>

          <div className="p-4 bg-[#F7F4EE] dark:bg-stone-900 border-2 border-black shadow-[3px_3px_0px_0px_#000]">
            <span className="text-[10px] font-black uppercase text-stone-600 dark:text-stone-400">AVERAGE LATENCY</span>
            <div className="flex flex-wrap items-baseline gap-1 mt-1">
              <span className="text-3xl font-black text-orange-700 dark:text-orange-400">{format(stats.avg_latency_ms)}</span>
              <span className="text-xs font-bold text-stone-600 dark:text-stone-400">ms</span>
            </div>
          </div>

          <div className="p-4 bg-[#F7F4EE] dark:bg-stone-900 border-2 border-black shadow-[3px_3px_0px_0px_#000]">
            <span className="text-[10px] font-black uppercase text-stone-600 dark:text-stone-400">P50 / P95 LATENCY</span>
            <div className="flex flex-wrap items-baseline gap-1.5 mt-1">
              <span className="text-xl font-black text-emerald-700 dark:text-emerald-300">{format(stats.p50_latency_ms)}</span>
              <span className="text-xs text-stone-400">/</span>
              <span className="text-xl font-black text-amber-700 dark:text-amber-300">{format(stats.p95_latency_ms)}</span>
              <span className="text-[10px] font-bold text-stone-600 dark:text-stone-400">ms</span>
            </div>
          </div>

          <div className="p-4 bg-[#F7F4EE] dark:bg-stone-900 border-2 border-black shadow-[3px_3px_0px_0px_#000]">
            <span className="text-[10px] font-black uppercase text-stone-600 dark:text-stone-400">ERROR / DEGRADED RATE</span>
            <div className="flex flex-wrap items-baseline gap-1 mt-1">
              <span className={`text-3xl font-black ${stats.error_rate_pct > 5 ? 'text-red-700 dark:text-red-300' : 'text-black dark:text-white'}`}>
                {typeof stats.error_rate_pct === 'number' ? `${format(stats.error_rate_pct)}%` : '—'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="scene-panel flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-4 min-w-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {['ALL', 'SEARCH', 'CHAT'].map((type) => (
            <button
              key={type}
              type="button"
              aria-pressed={filterType === type}
              onClick={() => { setFilterType(type); setPage(1) }}
              className="scene-button scene-button-choice scene-button-sm"
            >
              {type === 'ALL' ? 'ALL' : type === 'SEARCH' ? 'SEARCH' : 'CHATBOT'}
            </button>
          ))}
        </div>

        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            aria-label="Find query, trace ID or route"
            maxLength={2000}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Find query, trace ID or route..."
            className="w-full bg-[#F7F4EE] dark:bg-stone-900 border border-black px-8 py-1.5 text-xs text-black dark:text-white placeholder:text-stone-400 outline-none shadow-[2px_2px_0px_0px_#000]"
          />
        </div>
      </div>

      {data.stats && <p role="status" className="text-xs">{data.total} matching traces · Page {page} of {totalPages}</p>}
      {(searchQuery || filterType !== 'ALL') && <button type="button" className="scene-button scene-button-secondary scene-button-sm" onClick={() => { setSearchQuery(''); setQuery(''); setFilterType('ALL'); setPage(1) }}>Clear filters</button>}
      {/* Traces List */}
      {!data.stats ? null : filteredTraces.length === 0 ? (
        <div className="scene-panel p-12 text-center space-y-3 min-w-0">
          <Activity className="w-8 h-8 text-orange-700 dark:text-orange-400 mx-auto" />
          <h3 className="text-sm font-black uppercase text-black dark:text-white">{searchQuery || filterType !== 'ALL' ? 'NO MATCHING TRACES' : 'NO TRACES IN RAM'}</h3>
          <p className="text-xs text-stone-600 dark:text-stone-400 font-sans max-w-md mx-auto">
            Change the filters, or run a Search or Chatbot request to record traces.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredTraces.map((trace) => {
            const isExpanded = expandedId === trace.id
            const totalMs = trace.total_duration_ms || 1

            return (
              <div
                key={trace.id}
                className="scene-panel overflow-hidden transition-all min-w-0"
              >
                {/* Header Row */}
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  aria-controls={`trace-${trace.id}`}
                  onClick={() => setExpandedId(isExpanded ? null : trace.id)}
                  className="w-full text-left p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3 hover:bg-stone-100 dark:hover:bg-stone-900"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 min-w-0 flex-1">
                    <span
                      className={`px-2 py-0.5 text-[10px] font-black uppercase border shrink-0 ${
                        trace.type === 'chat'
                          ? 'bg-pink-100 dark:bg-pink-950/50 text-pink-700 dark:text-pink-300 border-pink-600'
                          : 'bg-blue-100 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border-blue-600'
                      }`}
                    >
                      {trace.type === 'chat' ? 'CHATBOT' : 'SEARCH'}
                    </span>

                    <div className="min-w-0 w-full">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="text-xs font-black text-black dark:text-white truncate">
                          "{trace.query}"
                        </span>
                        <span className="text-[10px] text-stone-400 font-normal shrink-0">
                          {trace.timestamp ? new Date(trace.timestamp).toLocaleTimeString() : ''}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[10px] text-stone-600 dark:text-stone-400 mt-0.5">
                        <span>ID: {trace.id}</span>
                        <span>STATUS: {trace.status}</span>
                        {trace.route && (
                          <span className="px-1.5 bg-stone-100 dark:bg-stone-800 border border-stone-300 dark:border-stone-700 text-[9px] font-bold uppercase">
                            ROUTE: {trace.route}
                          </span>
                        )}
                        {trace.metrics?.matches_count != null && (
                          <span>· {trace.metrics.matches_count} matches</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Waterfall Bar Preview + Total Latency */}
                  <div className="flex flex-wrap items-center gap-4">
                    {/* Compact Waterfall Bar */}
                    <div className="hidden sm:block relative w-48 h-3 bg-stone-100 dark:bg-stone-800 border border-black overflow-hidden">
                      {trace.spans?.map((span, idx) => {
                        const pct = (span.duration_ms / totalMs) * 100
                        const left = Math.max(0, Math.min(100, (span.start_offset_ms / totalMs) * 100))
                        const cfg = CATEGORY_CONFIG[span.category] || { color: '#6B7280' }
                        return (
                          <div
                            key={idx}
                            style={{ left: `${left}%`, width: `${Math.min(100 - left, Math.max(0.5, pct))}%`, backgroundColor: cfg.color }}
                            className="absolute top-0 h-full"
                            title={`${span.name}: ${span.duration_ms}ms (${pct.toFixed(1)}%)`}
                          />
                        )
                      })}
                    </div>

                    <div className="text-right">
                      <span className="px-2.5 py-1 bg-black text-orange-400 font-black text-xs border border-black shadow-[1.5px_1.5px_0px_0px_#000]">
                        {trace.total_duration_ms} ms
                      </span>
                    </div>

                    <div className="text-stone-600 dark:text-stone-400">
                      {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </div>
                  </div>
                </button>

                {/* Expanded Waterfall Breakdown & Inspector */}
                <AnimatePresence>
                  {isExpanded && (
                    <motion.div
                      id={`trace-${trace.id}`}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="border-t-2 border-black p-5 bg-[#F7F4EE]/30 dark:bg-stone-900/30 space-y-4 font-mono text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between pb-2 border-b border-stone-300 dark:border-stone-800">
                        <span className="font-black uppercase text-stone-700 dark:text-stone-300 flex items-center gap-2">
                          <Zap className="w-4 h-4 text-orange-700 dark:text-orange-400" />
                          WATERFALL TIMELINE & SPANS
                        </span>
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <button
                            type="button"
                            disabled={copying}
                            onClick={() => copy(JSON.stringify(trace, null, 2), trace.id)}
                            className="scene-button scene-button-secondary scene-button-sm"
                          >
                            {copiedId === trace.id ? <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-300" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedId === trace.id ? 'COPIED' : 'COPY JSON'}</span>
                          </button>
                        </div>
                      </div>

                      {/* Spans Gantt Table */}
                      <div className="space-y-2">
                        {trace.spans?.map((span, sIdx) => {
                          const cfg = CATEGORY_CONFIG[span.category] || {
                            label: span.category?.toUpperCase(),
                            color: '#6B7280',
                            bg: 'bg-stone-100 text-stone-700'
                          }
                          const startPct = Math.min(95, (span.start_offset_ms / totalMs) * 100)
                          const widthPct = Math.max(3, (span.duration_ms / totalMs) * 100)

                          return (
                            <div
                              key={sIdx}
                              className="scene-panel p-3 space-y-2 min-w-0"
                            >
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className={`px-2 py-0.5 text-[9px] font-black uppercase border ${cfg.bg}`}>
                                    {cfg.label}
                                  </span>
                                  <span className="font-bold text-black dark:text-white text-xs truncate">
                                    {span.name}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-3 text-[11px] text-stone-600 dark:text-stone-400 font-bold shrink-0">
                                  <span>START: +{span.start_offset_ms}ms</span>
                                  <span className="text-orange-700 dark:text-orange-400 font-black">
                                    {span.duration_ms} ms ({((span.duration_ms / totalMs) * 100).toFixed(1)}%)
                                  </span>
                                </div>
                              </div>

                              {/* Gantt Bar Visualization */}
                              <div className="w-full h-2.5 bg-stone-100 dark:bg-stone-800 border border-stone-300 dark:border-stone-700 relative overflow-hidden">
                                <div
                                  style={{
                                    left: `${startPct}%`,
                                    width: `${widthPct}%`,
                                    backgroundColor: cfg.color
                                  }}
                                  className="absolute top-0 bottom-0 shadow-sm"
                                />
                              </div>

                              {/* Span Details (if any) */}
                              {span.details && Object.keys(span.details).length > 0 && (
                                <div className="p-2.5 bg-[#F7F4EE] dark:bg-stone-900 border border-stone-300 dark:border-stone-800 text-[10px] space-y-1">
                                  {Object.entries(span.details).map(([k, v]) => (
                                    <div key={k} className="flex flex-wrap items-start gap-2">
                                      <span className="font-bold text-stone-600 dark:text-stone-400 uppercase">{k}:</span>
                                      <span className="text-black dark:text-stone-200 break-all font-mono">
                                        {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>

                      {/* Trace Metrics Summary */}
                      {trace.metrics && Object.keys(trace.metrics).length > 0 && (
                        <div className="scene-panel p-3 text-[11px] flex flex-wrap items-center gap-4 min-w-0">
                          <span className="font-black uppercase text-orange-700 dark:text-orange-400">METRICS:</span>
                          {Object.entries(trace.metrics).map(([k, v]) => (
                            <span key={k} className="text-stone-600 dark:text-stone-400">
                              <strong className="text-black dark:text-white uppercase">{k}:</strong>{' '}
                              {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                            </span>
                          ))}
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )
          })}
        </div>
      )}
      {totalPages > 1 && <nav aria-label="Trace pagination" className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <button type="button" disabled={loading || page === 1} onClick={() => setPage(value => value - 1)} className="scene-button scene-button-secondary scene-button-sm">Previous</button>
        <span>{page} / {totalPages}</span>
        <button type="button" disabled={loading || page >= totalPages} onClick={() => setPage(value => value + 1)} className="scene-button scene-button-secondary scene-button-sm">Next</button>
      </nav>}
      {confirmClear && <AdminDialog title="Clear trace buffer?" destructive busy={clearing} onClose={() => setConfirmClear(false)}>
        <p>This permanently removes all traces currently in this server’s RAM buffer.</p>
        {clearError && <AdminRequestError error={clearError} />}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" data-autofocus disabled={clearing} onClick={() => setConfirmClear(false)} className="scene-button scene-button-secondary scene-button-sm">Cancel</button>
          <button type="button" disabled={clearing} onClick={handleClear} className="scene-button scene-button-danger scene-button-sm">{clearing ? 'Clearing…' : 'Clear traces'}</button>
        </div>
      </AdminDialog>}
    </div>
  )
}
