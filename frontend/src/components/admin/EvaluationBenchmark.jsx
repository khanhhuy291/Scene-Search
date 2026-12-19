import { useEffect, useId, useState } from 'react'
import { FileBarChart, RefreshCw, TriangleAlert } from 'lucide-react'
import { getEvalReport } from '../../api/admin'
import { useAuth } from '../../context/AuthContext'
import { AdminRequestError } from './AdminRequestError'
import { MotEvaluationGuide } from './MotEvaluationGuide'
import { RetrievalModeGrid } from './RetrievalModeGrid'
import { SceneBenchmark } from './SceneBenchmark'
import { EVALUATION_BANDS } from './retrievalModes'

const metrics = [
  { key: 'precision_at_5', label: 'P@5' },
  { key: 'precision_at_10', label: 'P@10' },
  { key: 'recall_at_50', label: 'Recall@50' },
  { key: 'ndcg_at_10', label: 'nDCG@10' },
  { key: 'mrr', label: 'MRR' }
]
const formatPercent = (value) => Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '—'
const formatCount = (value) => Number.isFinite(value) ? value.toLocaleString('en-US') : '—'
const formatLatency = (value) => Number.isFinite(value) ? `${value.toFixed(1)} ms` : '—'
const muted = 'text-stone-600 dark:text-stone-400'
const headingCell = 'border-b border-stone-300 bg-[#F7F4EE] px-3 py-2.5 font-mono text-xs font-bold dark:border-stone-700 dark:bg-[#25201B]'
const labelCell = 'sticky left-0 z-10 border-r border-stone-200 text-left dark:border-stone-700'
const valueCell = 'whitespace-nowrap px-3 py-3 text-right font-mono text-sm tabular-nums'

const MotResults = ({ report, bands }) => (
  <div className="space-y-4">
    <dl className="flex flex-wrap gap-x-5 gap-y-2 text-xs">
      <div className="flex items-baseline gap-2">
        <dt className={muted}>Search mode</dt>
        <dd className="font-mono font-bold break-all">{report.search_mode || 'Not recorded'}</dd>
      </div>
      {Number.isInteger(report.result_limit) && (
        <div className="flex items-baseline gap-2">
          <dt className={muted}>Max results per query</dt>
          <dd className="font-mono font-bold">{report.result_limit}</dd>
        </div>
      )}
    </dl>

    <dl className="grid grid-cols-2 gap-px border border-stone-300 bg-stone-300 sm:grid-cols-3 xl:grid-cols-5 dark:border-stone-700 dark:bg-stone-700">
      {[
        ['Videos', formatCount(report.corpus_videos)],
        ['Keyframes', formatCount(report.corpus_keyframes)],
        ['Label join rate', formatPercent(report.join_rate)],
        ['Latency P50', formatLatency(report.latency_p50_ms)],
        ['Latency P95', formatLatency(report.latency_p95_ms)]
      ].map(([label, value]) => (
        <div key={label} className="min-w-0 bg-white p-3 dark:bg-[#1C1A17]">
          <dt className={`text-xs font-semibold ${muted}`}>{label}</dt>
          <dd className="mt-1 font-mono text-lg font-black tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>

    <div
      role="region"
      aria-label="Scroll MOT results table"
      tabIndex={0}
      className="overflow-x-auto border-2 border-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF5500] dark:border-stone-700"
    >
      <table className="w-full min-w-[48rem] border-separate border-spacing-0">
        <caption className="sr-only">MOT metrics by ground-truth band</caption>
        <thead>
          <tr>
            <th scope="col" className={`${headingCell} ${labelCell}`}>Ground-truth band</th>
            <th scope="col" className={`${headingCell} text-right`}>Scored</th>
            <th scope="col" className={`${headingCell} text-left`}>Status</th>
            {metrics.map(({ key, label }) => <th key={key} scope="col" className={`${headingCell} text-right`}>{label}</th>)}
          </tr>
        </thead>
        <tbody>
          {EVALUATION_BANDS.map((band) => {
            const values = bands[band.id]
            const scored = values?.scored > 0

            return (
              <tr key={band.id} className="[&:not(:last-child)>*]:border-b [&:not(:last-child)>*]:border-b-stone-200 dark:[&:not(:last-child)>*]:border-b-stone-700">
                <th scope="row" className={`${labelCell} bg-white px-3 py-3 text-sm font-bold dark:bg-[#1C1A17]`}>{band.name}</th>
                <td className={valueCell}>{formatCount(values?.scored)}</td>
                <td className="min-w-40 px-3 py-3">
                  <span className={`inline-block rounded-sm border px-2 py-0.5 font-mono text-[11px] font-bold ${scored
                    ? 'border-emerald-300 text-emerald-800 dark:border-emerald-800 dark:text-emerald-300'
                    : 'border-[#E6B78E] text-[#994000] dark:border-[#805331] dark:text-[#FFB57F]'}`}>
                    {scored ? 'Available' : 'Unavailable'}
                  </span>
                  {!scored && <p className={`mt-1 text-xs leading-snug ${muted}`}>
                    {values?.reason || (values ? 'No scored queries in this run' : 'Band missing from report')}
                  </p>}
                </td>
                {metrics.map(({ key }) => (
                  <td key={key} className={`${valueCell} ${scored ? '' : muted}`}>
                    {formatPercent(scored ? values[key] : null)}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>

    <p className={`text-xs ${muted}`}>
      Abstention controls: <strong>{formatCount(report.controls_passed)} passed</strong>, {formatCount(report.controls_failed)} failed.
    </p>
    {Array.isArray(report.notes) && report.notes.length > 0 && (
      <ul className={`list-disc space-y-1 pl-5 text-xs leading-relaxed ${muted}`}>
        {report.notes.map((note, index) => <li key={`${index}-${note}`}>{note}</li>)}
      </ul>
    )}
  </div>
)

export const EvaluationBenchmark = ({ refreshKey = 0 }) => {
  const { token } = useAuth()
  const [loadedReport, setLoadedReport] = useState(null)
  const [revision, setRevision] = useState(0)
  const reportHeadingId = useId()

  useEffect(() => {
    if (!token) return

    const controller = new AbortController()
    getEvalReport(token, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setLoadedReport({ token, revision, refreshKey, value })
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setLoadedReport({ token, revision, refreshKey, error })
        }
      })

    return () => controller.abort()
  }, [token, revision, refreshKey])

  const currentReport = loadedReport && loadedReport.token === token && loadedReport.revision === revision && loadedReport.refreshKey === refreshKey
    ? loadedReport
    : null
  const liveReport = currentReport?.value
  const reportError = currentReport?.error
  const reportLoading = Boolean(token && !currentReport)
  const refreshReport = () => setRevision((value) => value + 1)
  const report = liveReport?.report
  const bands = report?.bands && typeof report.bands === 'object' ? report.bands : {}
  const hasMotReport = liveReport?.available && EVALUATION_BANDS.some((band) => Object.hasOwn(bands, band.id))

  return (
    <div className="min-w-0 space-y-6 font-sans">
      <header className="border-b-2 border-black pb-4 dark:border-stone-700">
        <h2 className="text-2xl font-black uppercase tracking-tight sm:text-3xl">Search evaluation</h2>
        <p className={`mt-1 text-sm ${muted}`}>Compare retrieval quality and latency across search modes.</p>
      </header>

      <section className="space-y-3">
        <h3 className="text-base font-black">Supported retrieval modes</h3>
        <RetrievalModeGrid />
      </section>

      <SceneBenchmark />

      <section aria-labelledby={reportHeadingId} aria-busy={reportLoading} className="scene-panel min-w-0">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-300 bg-[#F7F4EE] p-4 sm:p-5 dark:border-stone-700 dark:bg-[#25201B]">
          <div className="min-w-0 space-y-2">
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 shrink-0 place-items-center border border-black bg-[#FF5500] text-black">
                <FileBarChart aria-hidden="true" className="h-4 w-4" />
              </span>
              <h3 id={reportHeadingId} className="text-lg font-black">Generated MOT report</h3>
            </div>
            {liveReport?.available && (
              <dl className={`space-y-1 break-all text-xs ${muted}`}>
                <div><dt className="inline font-bold">Source </dt><dd className="inline">{liveReport.path || 'Configured report'}</dd></div>
                {liveReport.generated_at && (
                  <div><dt className="inline font-bold">Generated </dt><dd className="inline">{new Date(liveReport.generated_at).toLocaleString('en-US')}</dd></div>
                )}
              </dl>
            )}
          </div>
          <button
            type="button"
            onClick={refreshReport}
            disabled={reportLoading || !token}
            className="inline-flex min-h-9 cursor-pointer items-center gap-2 border-2 border-black bg-[#FF5500] px-3 py-2 font-mono text-xs font-black text-black shadow-[2px_2px_0_#000] hover:bg-black hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF5500] disabled:cursor-default disabled:opacity-60"
          >
            <RefreshCw aria-hidden="true" className={`h-3.5 w-3.5 ${reportLoading ? 'animate-spin' : ''}`} />
            Refresh report
          </button>
        </header>

        <div className="p-4 sm:p-5">
          {reportLoading && <p role="status" className={`text-sm ${muted}`}>Loading report…</p>}
          {reportError && <AdminRequestError error={reportError} onRetry={refreshReport} />}
          {hasMotReport && <MotResults report={report} bands={bands} />}
          {!reportError && !hasMotReport && !reportLoading && (
            <div className="flex gap-3 border border-stone-300 p-4 dark:border-stone-700">
              <span className="grid h-7 w-7 shrink-0 place-items-center border border-black bg-[#FFD700] text-black">
                <TriangleAlert aria-hidden="true" className="h-4 w-4" />
              </span>
              <div className="min-w-0 space-y-2">
                <p className="font-bold">{liveReport?.available ? 'No MOT results in this file' : 'No generated MOT report'}</p>
                {liveReport?.detail && <p className={`text-sm break-words ${muted}`}>{liveReport.detail}</p>}
                <p className={`text-sm ${muted}`}>Generate a report using MOT annotations that match the indexed video and frame identifiers.</p>
                <code className="block w-fit max-w-full border border-stone-300 bg-[#F7F4EE] px-2 py-1.5 text-xs break-words dark:border-stone-700 dark:bg-[#25201B]">
                  make -C app eval mot=../data/mot_labels.csv out=../reports/eval
                </code>
              </div>
            </div>
          )}
        </div>
      </section>

      <MotEvaluationGuide />
    </div>
  )
}
