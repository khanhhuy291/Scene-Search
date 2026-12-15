import { useEffect, useState } from 'react'
import { AlertTriangle, BarChart3, RefreshCw } from 'lucide-react'
import { getEvalReport } from '../../api/admin'
import { useAuth } from '../../context/AuthContext'
import { DEFAULT_RETRIEVAL_MODE, EVALUATION_BANDS, EVALUATION_METRICS, RETRIEVAL_MODES } from './retrievalModes'
import { AdminRequestError } from './AdminRequestError'
import { SceneBenchmark } from './SceneBenchmark'

const formatNumber = (value, digits = 3) => (
  typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—'
)

const formatPercent = (value) => (
  typeof value === 'number' && Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '—'
)

const formatCount = (value) => (
  typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString() : '—'
)

export const EvaluationBenchmark = ({ refreshKey = 0 }) => {
  const { token } = useAuth()
  const [loadedReport, setLoadedReport] = useState(null)
  const [reportError, setReportError] = useState(null)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (!token) return

    setReportError(null)
    const controller = new AbortController()
    getEvalReport(token, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setLoadedReport({ token, revision, refreshKey, value })
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setReportError(error)
        }
      })

    return () => controller.abort()
  }, [token, revision, refreshKey])

  const liveReport = loadedReport && loadedReport.token === token && loadedReport.revision === revision && loadedReport.refreshKey === refreshKey
    ? loadedReport.value
    : null
  const reportLoading = Boolean(token && !liveReport && !reportError)
  const report = liveReport?.report
  const bands = report?.bands && typeof report.bands === 'object' ? report.bands : {}
  const hasMotReport = liveReport?.available && EVALUATION_BANDS.some((band) => Object.hasOwn(bands, band.id))

  return (
    <div className="space-y-6 font-sans animate-fadeIn">
      {reportError && <AdminRequestError error={reportError} onRetry={() => setRevision(value => value + 1)} />}
      <header className="scene-panel flex flex-col gap-2 p-5 min-w-0">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-5 w-5 text-orange-700 dark:text-orange-400" />
          <h2 className="font-mono text-lg font-black uppercase tracking-tight text-black dark:text-white">
            Search evaluation
          </h2>
        </div>
        <p className="text-sm text-stone-600 dark:text-stone-400">
          Compare scene retrieval results and inspect the independent MOT evaluation report when one is available.
        </p>
      </header>

      <section className="space-y-4">
        <div>
          <h3 className="font-mono text-sm font-black uppercase">Supported retrieval modes</h3>
          <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">
            The live search UI offers five ways to retrieve scene chunks. SigLIP + Qwen (RRF) is its default.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {RETRIEVAL_MODES.map((mode) => (
            <article key={mode.id} className="scene-panel space-y-2 p-4 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-mono text-sm font-black uppercase">{mode.name}</h4>
                <span className="border border-black bg-[#F7F4EE] px-2 py-0.5 font-mono text-[9px] font-bold uppercase dark:bg-stone-800">
                  {mode.family}
                </span>
              </div>
              <code className="text-[11px] text-stone-600 dark:text-stone-400">{mode.id}</code>
              <p className="text-xs leading-relaxed text-stone-700 dark:text-stone-300">{mode.description}</p>
              {mode.id === DEFAULT_RETRIEVAL_MODE && <span className="inline-block border border-black bg-[#00D084] px-2 py-0.5 font-mono text-[9px] font-bold uppercase text-black">Search UI default</span>}
            </article>
          ))}
        </div>
      </section>

      <SceneBenchmark />

      <section className="scene-panel space-y-4 p-5 min-w-0">
        <div>
          <h3 className="font-mono text-sm font-black uppercase">Independent MOT evaluation protocol</h3>
          <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">
            This evaluation joins returned results to independent object-tracking (MOT) labels. It uses a separate query set and scoring protocol.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {EVALUATION_BANDS.map((band) => (
            <div key={band.id} className="border border-stone-300 p-3">
              <h4 className="font-mono text-xs font-black uppercase">{band.name}</h4>
              <p className="mt-1 text-xs leading-relaxed text-stone-600 dark:text-stone-400">{band.groundTruth}</p>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {EVALUATION_METRICS.map((metric) => (
            <div key={metric.name} className="border border-stone-300 bg-[#F7F4EE] p-3 dark:bg-stone-900">
              <h4 className="font-mono text-[11px] font-black uppercase">{metric.name}</h4>
              <p className="mt-1 text-[11px] leading-relaxed text-stone-600 dark:text-stone-400">{metric.description}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="scene-panel space-y-5 p-5 min-w-0">
        <div className="flex flex-col justify-between gap-3 border-b-2 border-black pb-4 sm:flex-row sm:items-center">
          <div>
            <h3 className="font-mono text-sm font-black uppercase">Generated MOT report</h3>
            <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">
              {reportLoading
                ? 'Loading report…'
                : reportError ? 'The report could not be loaded.' : liveReport?.available
                  ? `Source: ${liveReport.path || 'configured report'} · Generated: ${liveReport.generated_at ? new Date(liveReport.generated_at).toLocaleString('en-US') : 'date unavailable'}`
                  : liveReport?.detail || 'No evaluation report is available.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setRevision((value) => value + 1)}
            disabled={reportLoading || !token}
            className="scene-button scene-button-secondary scene-button-sm"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${reportLoading ? 'animate-spin' : ''}`} />
            Refresh report
          </button>
        </div>

        {!reportError && !hasMotReport && !reportLoading && (
          <div className="space-y-3 border-2 border-black bg-[#F7F4EE] p-4 dark:bg-stone-900">
            <div className="flex items-center gap-2 font-mono text-xs font-black uppercase">
              <AlertTriangle className="h-4 w-4 text-orange-700 dark:text-orange-400" />
              {liveReport?.available ? 'No MOT results in this file' : 'No generated MOT report'}
            </div>
            <p className="text-xs leading-relaxed text-stone-600 dark:text-stone-400">
              Generate this report with MOT annotations that match the indexed video and frame identifiers.
            </p>
            <code className="block overflow-x-auto border border-black bg-black p-3 text-xs text-emerald-300">
              make -C app eval mot=../data/mot_labels.csv out=../reports/eval
            </code>
          </div>
        )}

        {hasMotReport && (
          <div className="space-y-5">
            <p className="text-xs text-stone-600 dark:text-stone-400">
              Search mode: {report.search_mode || 'Not recorded in this file'}
              {Number.isInteger(report.result_limit) ? ` · Up to ${report.result_limit} results per query` : ''}
            </p>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              {[
                ['Videos', formatCount(report.corpus_videos)],
                ['Keyframes', formatCount(report.corpus_keyframes)],
                ['Label join rate', formatPercent(report.join_rate)],
                ['Latency p50', `${formatNumber(report.latency_p50_ms, 1)} ms`],
                ['Latency p95', `${formatNumber(report.latency_p95_ms, 1)} ms`]
              ].map(([label, value]) => (
                <div key={label} className="border-2 border-black bg-[#F7F4EE] p-3 dark:bg-stone-900">
                  <span className="font-mono text-[9px] font-black uppercase text-stone-600 dark:text-stone-400">{label}</span>
                  <p className="mt-1 font-mono text-lg font-black">{value}</p>
                </div>
              ))}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b-2 border-black bg-[#F7F4EE] font-mono uppercase dark:bg-stone-900">
                    <th className="p-3">Ground-truth band</th>
                    <th className="p-3 text-right">Scored</th>
                    <th className="p-3">Status</th>
                    <th className="p-3 text-right">P@5</th>
                    <th className="p-3 text-right">P@10</th>
                    <th className="p-3 text-right">Recall@50</th>
                    <th className="p-3 text-right">nDCG@10</th>
                    <th className="p-3 text-right">MRR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-300">
                  {EVALUATION_BANDS.map((band) => {
                    const values = bands[band.id]
                    return (
                      <tr key={band.id}>
                        <td className="p-3 font-bold">{band.name}</td>
                        <td className="p-3 text-right">{values ? formatCount(values.scored) : '—'}</td>
                        <td className="p-3">
                          {values?.scored > 0
                            ? 'Available'
                            : values?.reason || (values ? 'Unavailable for this run' : 'Not present in report')}
                        </td>
                        <td className="p-3 text-right">{formatPercent(values?.scored > 0 ? values.precision_at_5 : null)}</td>
                        <td className="p-3 text-right">{formatPercent(values?.scored > 0 ? values.precision_at_10 : null)}</td>
                        <td className="p-3 text-right">{formatPercent(values?.scored > 0 ? values.recall_at_50 : null)}</td>
                        <td className="p-3 text-right">{formatPercent(values?.scored > 0 ? values.ndcg_at_10 : null)}</td>
                        <td className="p-3 text-right">{formatPercent(values?.scored > 0 ? values.mrr : null)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <p className="text-xs text-stone-600 dark:text-stone-400">
              Abstention controls: {formatCount(report.controls_passed)} passed, {formatCount(report.controls_failed)} failed.
              {' '}An unavailable band is shown with its reason; it is never converted to a zero score. Retrieval scores are displayed as percentages.
            </p>
            {Array.isArray(report.notes) && report.notes.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-xs text-stone-600 dark:text-stone-400">
                {report.notes.map((note, index) => <li key={`${index}-${note}`}>{note}</li>)}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  )
}
