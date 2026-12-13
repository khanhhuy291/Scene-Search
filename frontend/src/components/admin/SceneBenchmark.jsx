import { useState } from 'react'
import benchmark from './sceneBenchmarkData.json'
import multiModePreview from './multiModeBenchmarkPreview.json'
import { RETRIEVAL_MODES } from './retrievalModes'

const metricNames = ['Recall@5', 'Recall@10', 'Recall@20', 'nDCG@5', 'nDCG@10', 'MRR@10', 'Success@5', 'Grouped nDCG@10']
const labelSets = { hoa_giai: 'Adjudicated labels', A: 'Reviewer A', B: 'Reviewer B' }
const percent = (value) => `${(value * 100).toFixed(2)}%`
const points = (value) => `${value > 0 ? '+' : ''}${(value * 100).toFixed(2)}`
const latency = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const headingCell = 'px-3 py-3 text-right font-mono text-xs font-bold'
const valueCell = 'px-3 py-3 text-right font-mono text-xs tabular-nums'

// Use the Chapter 4 fixture for local layout review.
const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]'])
const multiModeRows = RETRIEVAL_MODES.map(({ id, name }) => ({
  id,
  name,
  mode: id,
  scores: multiModePreview.scores[id],
  latency: {
    ...multiModePreview.latency[id],
    requests: multiModePreview.latency[id].n
  }
}))

export const SceneBenchmark = () => {
  const [labels, setLabels] = useState('hoa_giai')
  const preview = loopbackHosts.has(globalThis.location.hostname)
  const dataset = preview ? multiModePreview : benchmark
  const modes = preview ? multiModeRows : benchmark.modes
  const comparison = benchmark.comparison[labels]
  const modeHeading = preview ? 'Retrieval mode' : 'Baseline mode'
  const latencyColumns = preview ? ['P50 (ms)', 'P95 (ms)', 'Queries'] : ['P50 (ms)', 'P95 (ms)', 'Requests', 'Errors', 'Degraded']

  return (
    <section className="space-y-5 border-3 border-black bg-white p-4 shadow-[5px_5px_0_#000] sm:p-6 dark:bg-[#1C1A17]">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-black pb-4">
        <div className="max-w-3xl space-y-2">
          <h3 className="text-lg font-black uppercase tracking-tight">{preview ? 'Multi-Mode scene retrieval' : 'Scene retrieval baseline'}</h3>
          <p className="font-mono text-xs text-stone-600 dark:text-stone-400">
            {dataset.queryCount} queries · {dataset.judgedPairs.toLocaleString('en-US')} judged pairs · {dataset.requestCount} {preview ? 'ranked lists' : 'responses'} · Up to {dataset.limit} results per query
          </p>
          {!preview && <p className="text-sm leading-relaxed text-stone-600 dark:text-stone-300">
            Measured on the scene-ingestion-v1 index. Reviewers scored the representative scene on each video card from 0 to 2; scores of 2 count as full matches. Recall covers the shared pool of judged scenes. The five current search modes are awaiting a scene benchmark run.
          </p>}
        </div>
        <label className="grid gap-1 text-xs font-semibold">
          Label set
          <select
            value={labels}
            onChange={(event) => setLabels(event.target.value)}
            className="border-2 border-black bg-[#F7F4EE] px-3 py-2 text-sm dark:bg-stone-900"
          >
            {Object.entries(labelSets).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[840px] border-collapse">
          <caption className="sr-only">{preview ? 'Multi-Mode retrieval quality by label set' : 'Scene retrieval quality by baseline mode and label set'}</caption>
          <thead className="bg-[#F7F4EE] dark:bg-stone-900">
            <tr className="border-b-2 border-black">
              <th scope="col" className="px-3 py-3 text-left font-mono text-xs">{modeHeading}</th>
              {metricNames.map((metric) => <th key={metric} scope="col" className={headingCell}>{metric}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-300 dark:divide-stone-700">
            {modes.map((mode) => (
              <tr key={mode.id}>
                <th scope="row" className="px-3 py-3 text-left text-sm font-bold">
                  {mode.name}<code className="block text-[11px] font-normal text-stone-500">{mode.mode}</code>
                </th>
                {metricNames.map((metric) => <td className={valueCell} key={metric}>{percent(mode.scores[labels][metric])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!preview && <p className="border-l-4 border-[#FF5500] bg-[#F7F4EE] px-4 py-3 text-sm leading-relaxed dark:bg-stone-900">
        Hybrid/RRF vs Qwen: {points(comparison.delta)} percentage points in nDCG@10 (95% paired bootstrap CI {points(comparison.range[0])} to {points(comparison.range[1])}).
        {' '}{comparison.right_better} queries improved, {comparison.tie} tied, {comparison.right_worse} declined.
      </p>}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[510px] border-collapse">
          <caption className="mb-2 text-left text-sm font-bold">{preview ? 'Multi-Mode latency' : 'HTTP latency and request outcomes'}</caption>
          <thead className="bg-[#F7F4EE] dark:bg-stone-900">
            <tr className="border-b-2 border-black">
              <th scope="col" className="px-3 py-3 text-left font-mono text-xs">{modeHeading}</th>
              {latencyColumns.map((label) => <th scope="col" key={label} className={headingCell}>{label}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-300 dark:divide-stone-700">
            {modes.map((mode) => (
              <tr key={mode.id}>
                <th scope="row" className="px-3 py-3 text-left text-sm">{mode.name}</th>
                {[
                  latency.format(mode.latency.p50),
                  latency.format(mode.latency.p95),
                  mode.latency.requests,
                  ...(preview ? [] : [mode.latency.errors, mode.latency.degraded])
                ].map((value, i) => (
                  <td key={i} className={valueCell}>{value}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!preview && <p className="text-xs text-stone-600 dark:text-stone-400">Source: {benchmark.source}. Latency is from the same recorded requests for all label sets.</p>}
    </section>
  )
}
