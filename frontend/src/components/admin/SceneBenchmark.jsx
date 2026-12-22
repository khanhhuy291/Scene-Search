import { useState } from 'react'
import { BarChart3, Timer } from 'lucide-react'
import benchmark from './sceneBenchmarkData.json'
import multiModeReport from './multiModeReport.json'
import { RETRIEVAL_MODES } from './retrievalModes'

const qualityGroups = [
  { id: 'recall', label: 'Recall', metrics: ['Recall@5', 'Recall@10', 'Recall@20'] },
  { id: 'ranking', label: 'Ranking quality', metrics: ['nDCG@5', 'nDCG@10', 'Grouped nDCG@10'] },
  { id: 'firstMatch', label: 'First match', metrics: ['Success@5', 'MRR@10'] }
]
const labelSets = { hoa_giai: 'Adjudicated labels', A: 'Reviewer A', B: 'Reviewer B' }
const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]'])
const whole = new Intl.NumberFormat('en-US')
const latency = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const percent = (value) => Number.isFinite(value) ? `${(value * 100).toFixed(2)}%` : '—'
const points = (value) => `${value > 0 ? '+' : ''}${(value * 100).toFixed(2)}`

const tableHeader = 'border-b border-black/15 bg-[#F7F4EE] dark:border-white/15 dark:bg-[#25201B]'
const modeColumn = 'sticky left-0 z-10 w-40 min-w-40 border-r border-black/15 px-3 py-3 text-left dark:border-white/15 sm:w-48 sm:min-w-48 sm:px-4'
const metricHeader = 'px-3 py-2 text-right font-mono text-[11px] font-bold whitespace-nowrap sm:px-4'
const metricCell = 'px-2 py-2 text-right font-mono text-sm tabular-nums whitespace-nowrap sm:px-3'
const groupDivider = 'border-l border-l-stone-300 dark:border-l-stone-600'
const bestValue = 'border-[#E6B78E] bg-[#FFF1E6] font-bold text-[#994000] dark:border-[#805331] dark:bg-[#3B281D] dark:text-[#FFB57F]'
const scrollFrame = 'overflow-x-auto border-2 border-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF5500] dark:border-stone-700'

const MetricValue = ({ children, highlighted }) => (
  <span className={`inline-block rounded-sm border px-2 py-0.5 ${highlighted ? bestValue : 'border-transparent'}`}>
    {children}
  </span>
)

const multiModeRows = RETRIEVAL_MODES.map(({ id, name }) => {
  const { scores, latency } = multiModeReport.modes[id]
  return { id, name, scores: { hoa_giai: scores }, latency }
})
const evaluations = [
  ['multiMode', 'Multi-Mode report'],
  ['baseline', 'Recorded baseline']
]

export const SceneBenchmark = () => {
  const [labels, setLabels] = useState('hoa_giai')
  const [metricGroup, setMetricGroup] = useState('all')
  const [evaluation, setEvaluation] = useState(() => loopbackHosts.has(globalThis.location.hostname) ? 'multiMode' : 'baseline')
  const showMultiMode = evaluation === 'multiMode'
  const dataset = showMultiMode ? multiModeReport : benchmark
  const modes = showMultiMode ? multiModeRows : benchmark.modes
  const activeLabels = showMultiMode ? 'hoa_giai' : labels
  const comparison = benchmark.comparison[labels]
  const groups = metricGroup === 'all' ? qualityGroups : qualityGroups.filter(({ id }) => id === metricGroup)
  const metrics = groups.flatMap((group) => group.metrics)
  const groupStarts = new Set(groups.slice(1).map((group) => group.metrics[0]))
  const modeHeading = showMultiMode ? 'Retrieval mode' : 'Baseline mode'
  const qualityTitle = showMultiMode ? 'Multi-Mode retrieval quality' : 'Scene retrieval quality by baseline mode and label set'
  const latencyTitle = showMultiMode ? 'Multi-Mode latency' : 'HTTP latency and request outcomes'
  const latencyColumns = [
    { key: 'requests', label: 'Requests', format: whole },
    ...(showMultiMode ? [{ key: 'succeeded', label: 'Successful', format: whole }] : []),
    { key: 'errors', label: 'Errors', format: whole },
    ...(showMultiMode ? [{ key: 'timeouts', label: 'Timeouts', format: whole }] : []),
    { key: 'degraded', label: 'Degraded', format: whole },
    { key: 'p50', label: 'P50 (ms)', format: latency },
    { key: 'p95', label: 'P95 (ms)', format: latency },
  ]
  const bestScores = Object.fromEntries(metrics.map((metric) => [
    metric, Math.max(...modes.map((mode) => mode.scores[activeLabels][metric]))
  ]))
  const bestLatency = {
    p50: Math.min(...modes.map((mode) => mode.latency.p50)),
    p95: Math.min(...modes.map((mode) => mode.latency.p95))
  }

  return (
    <section className="scene-panel min-w-0">
      <header className="space-y-4 border-b-2 border-black bg-[#F7F4EE] p-4 sm:p-6 dark:border-stone-700 dark:bg-[#25201B]">
        <div className="border-l-4 border-[#FF5500] pl-3">
          <h3 className="text-xl font-black uppercase tracking-tight sm:text-2xl">
            {showMultiMode ? 'Multi-Mode scene retrieval' : 'Scene retrieval baseline'}
          </h3>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-stone-700 dark:text-stone-300">
            {showMultiMode
              ? `Thesis report figures for the ${whole.format(multiModeReport.videoCount)}-video evaluation scenario. Recall uses the shared pool of judged segments.`
              : 'Reviewers scored each representative scene from 0 to 2 on the scene-ingestion-v1 index. Label 2 indicates a full match. Recall is measured within the shared pool of judged scenes.'}
          </p>
        </div>
        <div role="group" aria-label="Evaluation dataset" className="flex flex-wrap gap-2">
          {evaluations.map(([id, name]) => (
            <button
              key={id}
              type="button"
              aria-pressed={evaluation === id}
              onClick={() => setEvaluation(id)}
              className="scene-button scene-button-sm scene-button-choice"
            >
              {name}
            </button>
          ))}
        </div>
        <dl className="grid grid-cols-2 gap-px border border-black/20 bg-black/15 sm:grid-cols-4 dark:border-white/15 dark:bg-white/15">
          {[
            ['Queries', dataset.queryCount],
            ['Judged pairs', dataset.judgedPairs],
            [showMultiMode ? 'API requests' : 'Responses', dataset.requestCount],
            ['Max results per query', dataset.limit]
          ].map(([label, value]) => (
            <div key={label} className="min-w-0 bg-white px-3 py-2.5 sm:px-4 dark:bg-[#1C1A17]">
              <dt className="text-xs font-semibold text-stone-600 dark:text-stone-400">{label}</dt>
              <dd className="font-mono text-xl font-black tabular-nums">{whole.format(value)}</dd>
            </div>
          ))}
        </dl>
      </header>

      <div className="space-y-6 p-4 sm:p-6">
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h4 className="flex items-center gap-2 text-base font-black">
                <span className="grid h-7 w-7 shrink-0 place-items-center border border-black bg-[#FF5500] text-black">
                  <BarChart3 aria-hidden="true" className="h-4 w-4" />
                </span>
                Retrieval quality
              </h4>
              <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">Outlined values mark the best score in each column.</p>
            </div>
            {showMultiMode ? <p className="text-xs font-semibold">{labelSets.hoa_giai}</p> : <label className="flex items-center gap-2 text-xs font-semibold">
              Label set
              <select
                value={labels}
                onChange={(event) => setLabels(event.target.value)}
                className="border-2 border-black bg-white px-2 py-2 font-mono text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF5500] dark:border-stone-700 dark:bg-[#25201B]"
              >
                {Object.entries(labelSets).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </select>
            </label>}
          </div>

          <div role="group" aria-label="Quality metrics" className="flex flex-wrap gap-2">
            {[{ id: 'all', label: 'All metrics' }, ...qualityGroups].map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={metricGroup === id}
                onClick={() => setMetricGroup(id)}
                className="min-h-9 cursor-pointer border border-black px-3 py-1.5 font-mono text-xs font-bold hover:bg-[#FFF0E5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF5500] aria-pressed:bg-[#FF5500] aria-pressed:text-black dark:border-stone-600 dark:hover:bg-[#3B281D] dark:aria-pressed:bg-[#FF5500]"
              >
                {label}
              </button>
            ))}
          </div>

          <div aria-label="Scroll retrieval quality table" role="region" tabIndex={0} className={scrollFrame}>
            <table className={`w-full border-separate border-spacing-0 ${metricGroup === 'all' ? 'min-w-[56rem]' : 'min-w-[26rem]'}`}>
              <caption className="sr-only">{qualityTitle}</caption>
              <colgroup span={1} />
              {groups.map((group) => <colgroup key={group.id} span={group.metrics.length} />)}
              <thead>
                <tr>
                  <th scope="col" rowSpan={2} className={`${modeColumn} ${tableHeader} text-xs font-black`}>{modeHeading}</th>
                  {groups.map((group, index) => (
                    <th scope="colgroup" colSpan={group.metrics.length} key={group.id} className={`${tableHeader} px-3 pt-2 text-center text-xs font-bold ${index > 0 ? groupDivider : ''}`}>
                      {group.label}
                    </th>
                  ))}
                </tr>
                <tr>
                  {metrics.map((metric) => (
                    <th key={metric} scope="col" className={`${metricHeader} ${tableHeader} ${groupStarts.has(metric) ? groupDivider : ''}`}>{metric}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {modes.map((mode) => (
                  <tr key={mode.id} className="[&:not(:last-child)>*]:border-b [&:not(:last-child)>*]:border-black/10 dark:[&:not(:last-child)>*]:border-white/10">
                    <th scope="row" className={`${modeColumn} bg-white text-sm font-bold dark:bg-[#1C1A17]`}>{mode.name}</th>
                    {metrics.map((metric) => {
                      const score = mode.scores[activeLabels][metric]
                      const value = showMultiMode && metric === 'Success@5'
                        ? `${Math.round(score * dataset.queryCount)}/${dataset.queryCount}`
                        : percent(score)
                      return (
                        <td key={metric} className={`${metricCell} ${groupStarts.has(metric) ? groupDivider : ''}`}>
                          <MetricValue highlighted={Number.isFinite(score) && score === bestScores[metric]}>
                            {value}
                          </MetricValue>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {!showMultiMode && <p className="border-l-4 border-[#FF5500] bg-[#F7F4EE] px-3 py-2.5 text-sm leading-relaxed dark:bg-[#25201B]">
            <strong>Hybrid/RRF vs Qwen</strong>{' '}
            {points(comparison.delta)} percentage points in nDCG@10 (95% paired bootstrap CI {points(comparison.range[0])} to {points(comparison.range[1])}).
            {' '}{comparison.right_better} queries improved, {comparison.tie} tied, {comparison.right_worse} declined.
          </p>}
        </div>

        <div className="min-w-0 space-y-3">
          <div>
            <h4 className="flex items-center gap-2 text-base font-black">
              <span className="grid h-7 w-7 shrink-0 place-items-center border border-black bg-[#00D084] text-black">
                <Timer aria-hidden="true" className="h-4 w-4" />
              </span>
              {latencyTitle}
            </h4>
            <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">P50 is the median. P95 is the 95th percentile.</p>
          </div>
          <div role="region" aria-label="Scroll latency table" tabIndex={0} className={scrollFrame}>
            <table className={`w-full border-separate border-spacing-0 ${showMultiMode ? 'min-w-[48rem]' : 'min-w-[34rem]'}`}>
              <caption className="sr-only">{latencyTitle}</caption>
              <thead>
                <tr>
                  <th scope="col" className={`${modeColumn} ${tableHeader} text-xs font-black`}>{modeHeading}</th>
                  {latencyColumns.map(({ key, label }) => (
                    <th scope="col" key={key} className={`${metricHeader} ${tableHeader}`}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {modes.map((mode) => (
                  <tr key={mode.id} className="[&:not(:last-child)>*]:border-b [&:not(:last-child)>*]:border-black/10 dark:[&:not(:last-child)>*]:border-white/10">
                    <th scope="row" className={`${modeColumn} bg-white text-sm font-bold dark:bg-[#1C1A17]`}>{mode.name}</th>
                    {latencyColumns.map(({ key, format }) => {
                      const value = mode.latency[key]
                      return (
                        <td key={key} className={metricCell}>
                          <MetricValue highlighted={Number.isFinite(value) && value === bestLatency[key]}>
                            {Number.isFinite(value) ? format.format(value) : '—'}
                          </MetricValue>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!showMultiMode && <p className="text-xs text-stone-600 dark:text-stone-400">
            Source: {benchmark.source}. Latency uses the same recorded requests for all label sets.
          </p>}
        </div>
      </div>
    </section>
  )
}
