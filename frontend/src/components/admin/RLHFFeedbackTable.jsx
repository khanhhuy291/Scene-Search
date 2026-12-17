import React, { useEffect, useState, useRef, useCallback } from 'react'
import {
  Download,
  Sparkles,
  Search,
  ArrowUpDown,
  Layers,
  Eye,
  FileJson,
  RefreshCw
} from 'lucide-react'
import { fetchRLHFFeedback, fetchRLHFStats, downloadRLHFDataset } from '../../api/feedback'
import { AdminDialog } from './AdminDialog'
import { AdminRequestError } from './AdminRequestError'
import { useToast } from '../../context/ToastContext'

export const RLHFFeedbackTable = ({ refreshKey = 0 }) => {
  const { addToast } = useToast()
  const requestId = useRef(0)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [feedbackList, setFeedbackList] = useState([])
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [page, setPage] = useState(1)
  const pageSize = 10

  const [selectedItem, setSelectedItem] = useState(null)
  const [isExporting, setIsExporting] = useState(false)

  const loadData = useCallback(async () => {
    const id = ++requestId.current
    setLoading(true)
    setError(null)
    try {
      const [feedbacks, statData] = await Promise.all([
        fetchRLHFFeedback({ limit: pageSize, offset: (page - 1) * pageSize, q: searchQuery }),
        fetchRLHFStats()
      ])
      if (id !== requestId.current) return
      setFeedbackList(feedbacks.items || [])
      setTotal(feedbacks.total || 0)
      setStats(statData)
    } catch (err) {
      if (id === requestId.current) setError(err)
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }, [page, searchQuery])

  useEffect(() => {
    loadData()
    return () => { requestId.current += 1 }
  }, [loadData, refreshKey])

  const handleExport = async (format) => {
    setIsExporting(true)
    try {
      await downloadRLHFDataset(format)
      addToast(`Downloaded ${format.toUpperCase()} dataset successfully!`, 'success')
    } catch (err) {
      addToast(err.message || 'Failed to download dataset', 'error')
    } finally {
      setIsExporting(false)
    }
  }

  const totalPages = Math.ceil(total / pageSize) || 1

  return (
    <div className="space-y-6">
      {/* Metrics Banner */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="scene-panel p-4 min-w-0">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-indigo-500/10 text-indigo-400">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-stone-600 dark:text-stone-300">Total Submissions</p>
              <p className="text-xl font-bold text-black dark:text-white">{stats?.total_submissions ?? '—'}</p>
            </div>
          </div>
        </div>

        <div className="scene-panel p-4 min-w-0">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
              <Search className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-stone-600 dark:text-stone-300">Unique Queries</p>
              <p className="text-xl font-bold text-black dark:text-white">{stats?.total_unique_queries ?? '—'}</p>
            </div>
          </div>
        </div>

        <div className="scene-panel p-4 min-w-0">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-amber-500/10 text-amber-400">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-stone-600 dark:text-stone-300">Annotated Items</p>
              <p className="text-xl font-bold text-black dark:text-white">{stats?.total_reordered_items ?? '—'}</p>
            </div>
          </div>
        </div>

        <div className="scene-panel p-4 min-w-0">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-blue-500/10 text-blue-400">
              <ArrowUpDown className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-stone-600 dark:text-stone-300">Pairwise Pairs</p>
              <p className="text-xl font-bold text-black dark:text-white">{stats?.total_pairwise_preferences ?? '—'}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Toolbar & Actions */}
      <div className="scene-panel flex flex-col sm:flex-row items-center justify-between gap-4 p-4 min-w-0">
        <div className="relative flex-1 w-full max-w-md">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-600 dark:text-stone-300" />
          <input
            type="text"
            aria-label="Search feedback queries" placeholder="Search queries..."
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value)
              setPage(1)
            }}
            className="w-full pl-9 pr-4 py-2 bg-surface border border-border-base text-sm text-black dark:text-white focus:outline-none focus:border-brand-primary"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
          <button
            disabled={loading}
            onClick={() => loadData()}
            className="scene-button scene-button-secondary scene-button-sm"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            onClick={() => handleExport('pairwise')}
            disabled={loading || !!error || isExporting || !stats?.total_submissions}
            className="scene-button scene-button-primary scene-button-sm"
          >
            <FileJson className="w-4 h-4" />
            Export Pairwise (DPO / Cross-Encoder)
          </button>

          <button
            onClick={() => handleExport('listwise')}
            disabled={loading || !!error || isExporting || !stats?.total_submissions}
            className="scene-button scene-button-primary scene-button-sm"
          >
            <Download className="w-4 h-4" />
            Export Listwise (Qwen Reranker)
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="scene-panel overflow-hidden min-w-0">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface border-b border-border-base text-stone-600 dark:text-stone-300 text-xs uppercase">
              <tr>
                <th className="px-4 py-3">Search Query</th>
                <th className="px-4 py-3">Mode</th>
                <th className="px-4 py-3">Annotator</th>
                <th className="px-4 py-3">Items Count</th>
                <th className="px-4 py-3">Created At</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-base">
              {loading ? (
                <tr>
                  <td colSpan="6" className="px-4 py-8 text-center text-stone-600 dark:text-stone-300">
                    Loading RLHF feedback...
                  </td>
                </tr>
              ) : error ? (
                <tr><td colSpan="6" className="px-4 py-8 text-center">
                  <AdminRequestError error={error} onRetry={loadData} stale={Boolean(stats)} />
                </td></tr>
              ) : feedbackList.length === 0 ? (
                <tr>
                  <td colSpan="6" className="px-4 py-8 text-center text-stone-600 dark:text-stone-300">
                    {searchQuery ? 'No feedback matches this query.' : 'No RLHF ranking feedback found. Submit reordered rankings using RLHF RE-RANK on the Search page.'}
                  </td>
                </tr>
              ) : (
                feedbackList.map((item) => (
                  <tr key={item.id} className="hover:bg-surface-hover/50 transition">
                    <td className="px-4 py-3 font-medium text-black dark:text-white max-w-xs truncate">
                      "{item.query}"
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 text-xs bg-surface border border-border-base text-stone-700 dark:text-stone-200">
                        {item.mode}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-stone-700 dark:text-stone-200">
                      {item.user_email || 'Anonymous'}
                    </td>
                    <td className="px-4 py-3 text-stone-700 dark:text-stone-200">
                      {item.reordered_ranking?.length || 0} scenes
                    </td>
                    <td className="px-4 py-3 text-stone-600 dark:text-stone-300 text-xs">
                      {new Date(item.created_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => setSelectedItem(item)}
                        className="scene-button scene-button-secondary scene-button-sm"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Inspect Rerank
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-border-base bg-surface text-xs text-stone-600 dark:text-stone-300">
            <div>
              Showing {(page - 1) * pageSize + 1} to {Math.min(page * pageSize, total)} of {total} entries
            </div>
            <div className="flex gap-2">
              <button
                disabled={page === 1}
                onClick={() => setPage((p) => p - 1)}
                className="scene-button scene-button-secondary scene-button-sm"
              >
                Previous
              </button>
              <button
                disabled={page === totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="scene-button scene-button-secondary scene-button-sm"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Inspect Modal */}
      {selectedItem && (
        <AdminDialog title="RLHF re-ranking inspection" onClose={() => setSelectedItem(null)}>
          <p>Query: {selectedItem.query}</p>
            <div className="p-4 overflow-y-auto space-y-4 flex-1">
              {selectedItem.notes && (
                <div className="p-3 bg-surface border border-border-base text-xs text-stone-700 dark:text-stone-200">
                  <span className="font-medium text-black dark:text-white">Annotator Notes:</span> {selectedItem.notes}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Original Ranking */}
                <div className="border border-border-base p-3 bg-surface">
                  <h4 className="text-xs font-semibold text-stone-600 dark:text-stone-300 uppercase tracking-wider mb-2">
                    Original Search Order
                  </h4>
                  <div className="space-y-2">
                    {(selectedItem.original_ranking || []).map((scene, idx) => (
                      <div
                        key={idx}
                        className="scene-panel flex flex-wrap items-center justify-between gap-3 p-2 text-xs min-w-0"
                      >
                        <div className="flex items-center gap-2">
                          <span className="w-5 h-5 rounded-full bg-border-base text-stone-600 dark:text-stone-300 flex items-center justify-center font-bold">
                            {idx + 1}
                          </span>
                          <span className="truncate max-w-[180px] font-mono text-black dark:text-white">
                            {scene.scene_id}
                          </span>
                        </div>
                        {scene.score != null && (
                          <span className="text-stone-600 dark:text-stone-300 font-mono">{Number(scene.score).toFixed(3)}</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Reordered Ranking */}
                <div className="border border-emerald-500/30 p-3 bg-emerald-500/5">
                  <h4 className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 uppercase tracking-wider mb-2">
                    Human Preferred Order (Target)
                  </h4>
                  <div className="space-y-2">
                    {(selectedItem.reordered_ranking || []).map((scene, idx) => {
                      const origIndex = (selectedItem.original_ranking || []).findIndex(
                        (o) => o.scene_id === scene.scene_id
                      )
                      const diff = origIndex >= 0 ? origIndex - idx : 0

                      return (
                        <div
                          key={idx}
                          className="flex flex-wrap items-center justify-between gap-3 p-2 bg-surface-elevated border border-emerald-500/20 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <span className="w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center font-bold">
                              {idx + 1}
                            </span>
                            <span className="truncate max-w-[180px] font-mono text-black dark:text-white">
                              {scene.scene_id}
                            </span>
                          </div>
                          {diff !== 0 && (
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                diff > 0
                                  ? 'bg-emerald-500/20 text-emerald-400'
                                  : 'bg-rose-500/20 text-rose-400'
                              }`}
                            >
                              {diff > 0 ? `▲${diff}` : `▼${Math.abs(diff)}`}
                            </span>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-border-base bg-surface flex justify-end">
              <button
                onClick={() => setSelectedItem(null)}
                className="scene-button scene-button-secondary scene-button-sm"
              >
                Close
              </button>
            </div>
        </AdminDialog>
      )}
    </div>
  )
}
