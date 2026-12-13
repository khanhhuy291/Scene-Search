import { useId } from 'react'
import { ClipboardList, ListChecks } from 'lucide-react'
import { EVALUATION_BANDS, EVALUATION_METRICS } from './retrievalModes'

const panel = 'min-w-0 border-2 border-black bg-white shadow-[4px_4px_0_#000] dark:bg-[#1C1A17]'
const panelHeader = 'border-b border-stone-200 px-4 py-4 sm:px-5 dark:border-stone-700'
const list = 'divide-y divide-stone-200 px-4 sm:px-5 dark:divide-stone-700'

export const MotEvaluationGuide = () => {
  const id = useId()

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
      <section aria-labelledby={`${id}-labels`} className={panel}>
        <header className={panelHeader}>
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center border border-black bg-[#FFD700] text-black">
              <ClipboardList aria-hidden="true" className="h-4 w-4" />
            </span>
            <h3 id={`${id}-labels`} className="text-base font-black">Ground truth used by the evaluation harness</h3>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-stone-600 dark:text-stone-400">
            The MOT evaluation compares results with independent video and frame annotations.
          </p>
        </header>
        <dl className={list}>
          {EVALUATION_BANDS.map((band) => (
            <div key={band.id} className="space-y-1 py-3">
              <dt className="font-mono text-xs font-bold">{band.name}</dt>
              <dd className="text-sm leading-snug text-stone-600 dark:text-stone-400">{band.groundTruth}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby={`${id}-metrics`} className={panel}>
        <header className={panelHeader}>
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center border border-black bg-[#00D084] text-black">
              <ListChecks aria-hidden="true" className="h-4 w-4" />
            </span>
            <h3 id={`${id}-metrics`} className="text-base font-black">Metrics reported per run</h3>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-stone-600 dark:text-stone-400">
            These metrics use the MOT query set and its annotations.
          </p>
        </header>
        <dl className={list}>
          {EVALUATION_METRICS.map((metric) => (
            <div key={metric.name} className="grid gap-1 py-3 sm:grid-cols-[9.5rem_1fr] sm:gap-3">
              <dt className="font-mono text-xs font-bold">{metric.name}</dt>
              <dd className="text-sm leading-snug text-stone-600 dark:text-stone-400">{metric.description}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  )
}
