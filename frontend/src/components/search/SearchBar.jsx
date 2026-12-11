import React, { useState } from "react"
import { useLanguage } from "../../context/LanguageContext"
import { AnimatePresence, motion } from "framer-motion"
import { Search, Sliders, Sparkles } from "lucide-react"
import { DEFAULT_SEARCH_OPTIONS, DEFAULT_MIN_SCORE, METADATA_FILTERS, filterDraft, metadataFilters } from "../../lib/searchOptions"

export const SEARCH_MODES = [
  { id: "siglip", label: "SigLIP", hint: "Compare the query with SigLIP visual embeddings" },
  { id: "qwen", label: "Qwen", hint: "Compare the query with Qwen visual embeddings" },
  { id: "caption", label: "Caption embedding", hint: "Compare the query with Qwen text embeddings of ingestion captions" },
  { id: "siglip_qwen_rrf", label: "RRF SigLIP + Qwen", hint: "Combine SigLIP and Qwen rankings with RRF" },
  { id: "qwen_caption_rrf", label: "RRF Qwen + Caption", hint: "Combine Qwen visual and caption embedding rankings with RRF" }
]

const PAGE_SIZES = [12, 24, 48, 96]

export const SearchBar = ({ initialQuery = "", onSearch, onOptionsChange, isSearching, options = DEFAULT_SEARCH_OPTIONS, compact = false }) => {
  const { t, isVietnamese } = useLanguage()
  const [query, setQuery] = useState(initialQuery)
  const { mode, limit } = options
  const [showFilters, setShowFilters] = useState(true)
  const [minimum, setMinimum] = useState(options.minScore ?? DEFAULT_MIN_SCORE)
  const [draft, setDraft] = useState(() => filterDraft(options.filters))
  const validMinimum = minimum !== '' && Number.isFinite(Number(minimum)) && Number(minimum) >= 0 && Number(minimum) <= 1
  React.useEffect(() => { setMinimum(options.minScore ?? DEFAULT_MIN_SCORE) }, [options.minScore])
  React.useEffect(() => { setDraft(filterDraft(options.filters)) }, [options.filters])
  const currentOptions = (changes = {}) => ({
    ...options, mode, limit, minScore: Number(minimum),
    filters: metadataFilters(draft, options.filters), ...changes
  })

  React.useEffect(() => {
    if (initialQuery !== undefined) {
      setQuery(initialQuery)
    }
  }, [initialQuery])

  const sampleQueries = isVietnamese
    ? [
        "đường mưa có xe ô tô",
        "lái xe qua hầm",
        "đường tuyết ban ngày",
        "xe màu vàng và đèn đỏ",
        "cao tốc sương mù lúc hoàng hôn"
      ]
    : [
        "rainy street with cars",
        "driving through a tunnel",
        "snowy road in daylight",
        "yellow vehicle and red light",
        "foggy highway at dusk"
      ]

  const handleSubmit = (e) => {
    e.preventDefault()
    if (!query.trim() || !validMinimum) return
    onSearch(query, currentOptions())
  }

  const handleSampleClick = (promptText) => {
    if (!validMinimum) return
    setQuery(promptText)
    onSearch(promptText, currentOptions())
  }

  return (
    <div className={`w-full mx-auto space-y-3 font-mono ${compact ? "max-w-5xl" : "max-w-6xl"}`}>
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="bg-white dark:bg-[#1A1815] p-2 sm:p-2.5 border-2 border-black dark:border-[#2E2A25] shadow-[4px_4px_0px_0px_#000] dark:shadow-[4px_4px_0px_0px_#FF5500] transition-all focus-within:shadow-[6px_6px_0px_0px_#FF5500]">
          <div className="flex items-center gap-2 sm:gap-3 px-1.5">
            <div className="w-7 h-7 bg-black text-white flex items-center justify-center font-mono font-black text-xs shrink-0">
              S
            </div>

            <input
              id="search-input"
              aria-label="Scene description"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("search.placeholder")}
              className="w-full min-w-0 bg-transparent text-black dark:text-white placeholder:text-stone-400 text-xs sm:text-sm font-mono font-bold outline-none border-none focus:ring-0"
            />

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowFilters((open) => !open)}
                aria-expanded={showFilters}
                aria-label="Search Options"
                className={`p-2 border-2 font-mono text-xs font-black uppercase transition-all cursor-pointer ${
                  showFilters
                    ? "bg-black text-white border-black shadow-[2px_2px_0px_0px_#FF5500]"
                    : "bg-[#F7F4EE] dark:bg-stone-800 border-black dark:border-stone-700 text-black dark:text-white hover:bg-black hover:text-white"
                }`}
                title="Search Options"
              >
                <Sliders className="w-3.5 h-3.5" />
              </button>

              <button
                type="submit"
                aria-label={t("search.btn")}
                aria-busy={isSearching}
                disabled={isSearching || !query.trim()}
                className="px-4 sm:px-5 py-2 bg-black hover:bg-[#FF5500] text-white hover:text-black font-mono font-black text-xs uppercase tracking-wider border-2 border-black shadow-[2px_2px_0px_0px_rgba(0,0,0,0.5)] active:translate-x-0.5 active:translate-y-0.5 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                {isSearching ? (
                  <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                ) : (
                  <>
                    <Search className="w-3.5 h-3.5 stroke-[2.5]" />
                    <span>{t("search.btn")}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        <AnimatePresence>
          {showFilters && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="bg-[#F7F4EE] dark:bg-[#1C1A17] border-2 border-black dark:border-[#2E2A25] shadow-[4px_4px_0px_0px_#000] p-4 grid grid-cols-1 md:grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-4 gap-y-4 text-left"
            >
              <div className="space-y-2 min-w-0">
                <span className="block text-[10px] font-mono font-black uppercase tracking-wider text-stone-600 dark:text-stone-400">
                  {isVietnamese ? "Chiến lược tìm kiếm" : "Search strategy"}
                </span>
                <div className="flex flex-wrap gap-2" role="group" aria-label={isVietnamese ? "Chiến lược tìm kiếm" : "Search strategy"}>
                  {[["direct", "Direct Search"], ["agentic", "Agent Search"]].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      disabled={!validMinimum}
                      aria-pressed={(options.strategy || "direct") === value}
                      onClick={() => onOptionsChange?.(currentOptions({ strategy: value }))}
                      className={`px-3 py-1 border-2 text-[10px] font-mono font-black uppercase transition-all cursor-pointer ${
                        (options.strategy || "direct") === value
                          ? "bg-black text-white border-black shadow-[2px_2px_0px_0px_#FF5500]"
                          : "bg-white dark:bg-stone-800 text-black dark:text-stone-200 border-black/60 dark:border-stone-700 hover:border-black hover:bg-black hover:text-white"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-2 min-w-0">
                <span className="block text-[10px] font-mono font-black uppercase tracking-wider text-stone-600 dark:text-stone-400">
                  {t("search.signals")}
                </span>
                <div className="flex flex-wrap gap-2">
                  {SEARCH_MODES.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      disabled={!validMinimum}
                      onClick={() => {
                        onOptionsChange?.(currentOptions({ mode: option.id }))
                      }}
                      title={option.hint}
                      aria-pressed={mode === option.id}
                      className={`px-3 py-1 border-2 text-[10px] font-mono font-black uppercase transition-all cursor-pointer ${
                        mode === option.id
                          ? "bg-black text-white border-black shadow-[2px_2px_0px_0px_#FF5500]"
                          : "bg-white dark:bg-stone-800 text-black dark:text-stone-200 border-black/60 dark:border-stone-700 hover:border-black hover:bg-black hover:text-white"
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 min-w-0">
                <span className="block text-[10px] font-mono font-black uppercase tracking-wider text-stone-600 dark:text-stone-400">
                  {t("search.results_per_page")}
                </span>
                <div className="flex flex-wrap gap-2">
                  {PAGE_SIZES.map((size) => (
                    <button
                      key={size}
                      type="button"
                      aria-pressed={limit === size}
                      onClick={() => {
                        onOptionsChange?.(currentOptions({ limit: size }))
                      }}
                      className={`min-w-10 px-2.5 py-1 border-2 text-[10px] font-mono font-black transition-all cursor-pointer ${
                        limit === size
                          ? "bg-black text-white border-black shadow-[2px_2px_0px_0px_#FF5500]"
                          : "bg-white dark:bg-stone-800 text-black dark:text-stone-200 border-black/60 dark:border-stone-700 hover:border-black hover:bg-black hover:text-white"
                      }`}
                    >
                      {size}
                    </button>
                  ))}
                </div>
              </div>
              <details className="md:col-span-3 w-full border-t border-black/20 pt-3 text-xs">
                <summary className="font-bold cursor-pointer">Similarity & metadata filters</summary>
                <label className="block mt-3 font-bold">Minimum cosine similarity
                  <input type="number" min="0" max="1" step="0.01" required value={minimum}
                    onChange={event => setMinimum(event.target.value)}
                    className="block mt-1 p-2 border border-black bg-white dark:bg-stone-900 w-28" />
                </label>
                <p className="mt-2 text-stone-500">0 disables the cutoff. For RRF, this filters each tower before fusion. Similarity is not a probability or content verification.</p>
                <div className="grid sm:grid-cols-2 gap-3 mt-3">
                  {METADATA_FILTERS.map(([key, label, example]) => <label key={key}>{label}
                    <input value={draft[key] || ''} placeholder={example}
                      onChange={event => setDraft(previous => ({ ...previous, [key]: event.target.value }))}
                      className="block mt-1 p-2 border border-black bg-white dark:bg-stone-900 w-full" />
                  </label>)}
                </div>
                <p className="mt-2 text-stone-500">Comma-separated metadata values. Different filters are combined with AND; unknown or missing metadata will not match a selected filter.</p>
                <button type="button" className="mt-3 border-2 border-black px-3 py-2 font-bold" onClick={event => {
                  if (event.currentTarget.form.reportValidity()) onOptionsChange?.(currentOptions())
                }}>Apply filters</button>
              </details>
            </motion.div>
          )}
        </AnimatePresence>
      </form>

      {/* Suggested Query Chips: only on initial full-size view */}
      {!compact && (
        <div className="flex items-center gap-2 flex-wrap text-xs justify-center font-mono">
          <span className="text-stone-500 text-[10px] font-black uppercase tracking-widest shrink-0 flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-[#FF5500]" />
            {t("search.try")}
          </span>
          {sampleQueries.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => handleSampleClick(prompt)}
              className="px-2.5 py-1 bg-white dark:bg-stone-800 hover:bg-black hover:text-white text-black dark:text-white border-2 border-black font-mono text-[11px] font-bold shadow-[2px_2px_0px_0px_#000] hover:shadow-none hover:translate-x-0.5 hover:translate-y-0.5 transition-all cursor-pointer"
            >
              “{prompt}”
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
