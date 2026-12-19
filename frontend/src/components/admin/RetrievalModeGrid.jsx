import { DEFAULT_RETRIEVAL_MODE, RETRIEVAL_MODES } from './retrievalModes'

export const RetrievalModeGrid = () => (
  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12.5rem),1fr))] gap-4">
    {RETRIEVAL_MODES.map((mode) => {
      const isDefault = mode.id === DEFAULT_RETRIEVAL_MODE

      return (
        <article
          key={mode.id}
          className="flex flex-col justify-between gap-4 border-2 border-black bg-white p-4 shadow-[3px_3px_0_#000] dark:bg-[#1C1A17]"
        >
          <div className="space-y-2">
            <h3 className="text-base font-black leading-tight">{mode.name}</h3>
            <p className="text-sm leading-snug text-stone-700 dark:text-stone-300">{mode.description}</p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/15 pt-3 dark:border-white/15">
            <span className="font-mono text-[11px] break-all text-stone-600 dark:text-stone-400">{mode.id}</span>
            {isDefault && <span className="border border-black bg-[#FF5500] px-2 py-0.5 font-mono text-[10px] font-bold text-black">Search default</span>}
          </div>
        </article>
      )
    })}
  </div>
)
