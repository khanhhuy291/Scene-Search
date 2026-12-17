import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { SearchBar } from "../components/search/SearchBar"
import { SceneGrid } from "../components/search/SceneGrid"
import { SelectionTray } from "../components/search/SelectionTray"
import { DraftRail } from "../components/search/DraftRail"
import { useAuth } from "../context/AuthContext"
import { useToast } from "../context/ToastContext"
import { useDataset } from "../context/DatasetContext"
import { useLanguage } from "../context/LanguageContext"
import { useSearchSession } from "../context/SearchSessionContext"
import { searchScenes } from "../lib/searchApi"
import { DEFAULT_SEARCH_OPTIONS } from "../lib/searchOptions"
import { Terminal, Database, Layers, Sparkles, ChevronDown, ChevronUp } from "lucide-react"

const EMPTY_RESULT = {
  scenes: [],
  totalVideos: 0,
  totalKeyframes: 0,
  interpretedQuery: "",
  requiredConcepts: [],
  excludedConcepts: [],
  unmatchedTerms: [],
  exhaustive: false,
  signalsUsed: [],
  belowThreshold: false,
  unconfirmedConcepts: [],
  nextCursor: null,
  tookMs: 0,
  modelVersion: "",
  degraded: false,
  source: "api"
}

export const SearchPage = () => {
  const { isEngineer } = useAuth()
  const { addToast } = useToast()
  const { activeDraft, removeItem } = useDataset()
  const { t } = useLanguage()
  const [searchParams, setSearchParams] = useSearchParams()
  const urlQuery = searchParams.get("q") || ""
  const cache = useSearchSession()
  const [restored] = useState(() => cache.current && (!urlQuery || cache.current.currentQuery === urlQuery) ? cache.current : null)
  const [currentQuery, setCurrentQuery] = useState(restored?.currentQuery ?? urlQuery)
  const [result, setResult] = useState(restored?.result ?? EMPTY_RESULT)
  const [isSearching, setIsSearching] = useState(false)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [error, setError] = useState(restored?.error ?? null)
  const [hasSearched, setHasSearched] = useState(restored?.hasSearched ?? false)
  const [heroExpanded, setHeroExpanded] = useState(restored?.heroExpanded ?? false)
  const [searchOptions, setSearchOptions] = useState(restored?.searchOptions ?? DEFAULT_SEARCH_OPTIONS)
  const [sortBy, setSortBy] = useState(restored?.sortBy ?? "relevance")
  const searchBarState = useRef(restored?.searchBarState)
  const resumeSearch = useRef(restored?.isSearching ?? false)

  const activeRequest = useRef(null)

  useEffect(() => () => {
    const request = activeRequest.current
    activeRequest.current = null
    request?.abort()
  }, [])

  useLayoutEffect(() => () => {
    cache.current = {
      currentQuery, result, error, hasSearched, heroExpanded, searchOptions, sortBy, isSearching,
      searchBarState: searchBarState.current, scrollY: window.scrollY
    }
  }, [cache, currentQuery, result, error, hasSearched, heroExpanded, searchOptions, sortBy, isSearching])

  useLayoutEffect(() => {
    if (!restored) return
    const frame = requestAnimationFrame(() => window.scrollTo({ top: restored.scrollY, behavior: "instant" }))
    return () => cancelAnimationFrame(frame)
  }, [restored])

  const runSearch = useCallback(
    async (queryText, options = {}) => {
      const trimmed = queryText.trim()
      if (!trimmed) return

      activeRequest.current?.abort()
      const controller = new AbortController()
      activeRequest.current = controller
      setIsLoadingMore(false)

      const strategy = options.strategy ?? searchOptions.strategy
      const mode = options.mode ?? searchOptions.mode
      const limit = options.limit ?? searchOptions.limit
      const minScore = options.minScore ?? searchOptions.minScore
      const filters = options.filters ?? searchOptions.filters
      setSearchOptions({ strategy, mode, limit, minScore, filters })

      setIsSearching(true)
      setError(null)
      setCurrentQuery(trimmed)
      setHasSearched(true)
      setHeroExpanded(false)

      try {
        const next = await searchScenes({
          query: trimmed,
          strategy,
          mode,
          limit,
          minScore,
          filters,
          signal: controller.signal
        })
        if (activeRequest.current !== controller) return
        setResult(next)
        setHasSearched(true)

        if (next.totalVideos === 0) {
          addToast(
            next.belowThreshold
              ? `No chunks meet the selected filters and similarity cutoff for "${trimmed}"`
              : `No scenes matched "${trimmed}"`,
            "info"
          )
        } else {
          const scope = next.exhaustive
            ? `all ${next.totalVideos} matching videos`
            : `${next.totalVideos} matching videos`
          addToast(`Found ${scope} (${next.totalChunks} chunks)`, "success")
        }

      } catch (caught) {
        if (caught.name === "AbortError" || activeRequest.current !== controller) return
        setError(caught.message)
        setResult(EMPTY_RESULT)
        setHasSearched(true)
        addToast(caught.message, "error")
      } finally {
        if (activeRequest.current === controller) {
          activeRequest.current = null
          setIsSearching(false)
        }
      }
    },
    [addToast, searchOptions]
  )

  useEffect(() => {
    if (resumeSearch.current) {
      resumeSearch.current = false
      runSearch(currentQuery)
    } else if (urlQuery && urlQuery !== currentQuery) {
      setCurrentQuery(urlQuery)
      runSearch(urlQuery)
    } else if (urlQuery && !hasSearched) {
      runSearch(urlQuery)
    } else if (!urlQuery && currentQuery) {
      setSearchParams({ q: currentQuery }, { replace: true })
    }
  }, [urlQuery, currentQuery, hasSearched, runSearch, setSearchParams])

  const handleSearch = (queryText, options = {}) => {
    const trimmed = queryText.trim()
    if (trimmed) {
      searchBarState.current = { ...searchBarState.current, query: trimmed }
      setSearchParams({ q: trimmed })
    }
    runSearch(trimmed, options)
  }

  const handleOptionsChange = (options) => {
    setSearchOptions((prev) => ({ ...prev, ...options }))
    if (!hasSearched || !currentQuery) return
    runSearch(currentQuery, options)
  }

  const handleLoadMore = async () => {
    if (!result.nextCursor || isLoadingMore || isSearching) return
    const controller = new AbortController()
    activeRequest.current = controller
    setIsLoadingMore(true)
    try {
      const next = await searchScenes({
        query: currentQuery,
        cursor: result.nextCursor,
        strategy: searchOptions.strategy,
        mode: searchOptions.mode,
        limit: searchOptions.limit,
        minScore: searchOptions.minScore,
        filters: searchOptions.filters,
        signal: controller.signal
      })
      if (activeRequest.current !== controller) return
      setResult((previous) => ({
        ...next,
        scenes: [...previous.scenes, ...next.scenes]
      }))
    } catch (caught) {
      if (caught.name === "AbortError" || activeRequest.current !== controller) return
      addToast(caught.message, "error")
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null
        setIsLoadingMore(false)
      }
    }
  }

  // Keyboard shortcut listener (/ to focus search)
  useEffect(() => {
    const handleKey = (e) => {
      const isInput = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName)
      if (e.key === "/" && !isInput) {
        e.preventDefault()
        const input = document.getElementById("search-input")
        if (input) {
          input.focus()
          input.select()
        }
      }
    }
    window.addEventListener("keydown", handleKey)
    return () => window.removeEventListener("keydown", handleKey)
  }, [])

  const searchMeta = {
    query: currentQuery,
    mode: result.mode || searchOptions.mode,
    requiredConcepts: result.requiredConcepts,
    excludedConcepts: result.excludedConcepts,
    modelVersion: result.modelVersion
  }

  const draftItems = activeDraft?.items || []
  const hasDraftItems = isEngineer && draftItems.length > 0

  return (
    <div className="search-workspace max-w-[1700px] mx-auto px-4 sm:px-8 py-6 space-y-6 font-sans pb-[calc(var(--selection-tray-height)+2rem)]">
      {/* State 1: Initial Landing View before any search (100% Centered Single-Column Layout) */}
      {!hasSearched && !isSearching && !hasDraftItems ? (
        <div className="space-y-8 max-w-6xl mx-auto pt-4 animate-fadeIn">
          {/* Top Banner / Hero Area */}
          <div className="text-center space-y-4">
            <div className="inline-flex items-center gap-2 px-3.5 py-1 bg-white dark:bg-[#1A1815] border-2 border-black dark:border-[#2E2A25] font-mono text-[11px] font-black uppercase tracking-wider shadow-[2px_2px_0px_0px_#000]">
              <Terminal className="w-3.5 h-3.5 text-[#FF5500]" />
              <span>MULTIMODAL NEURAL SEARCH // QDRANT HNSW + QWEN3-VL & SIGLIP</span>
            </div>

            <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-black dark:text-white uppercase leading-none">
              SEMANTIC SCENE <span className="text-[#FF5500]">SEARCH</span>
            </h1>

            <p className="text-stone-600 dark:text-stone-400 text-sm max-w-xl mx-auto font-medium">
              Search scene chunks using SigLIP, Qwen, caption embeddings, or two combined rankings with RRF.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1 font-mono text-[11px] font-bold">
              <span className="px-2.5 py-1 bg-[#F7F4EE] dark:bg-stone-800 border border-black text-black dark:text-white flex items-center gap-1.5">
                <Database className="w-3 h-3 text-[#FF5500]" /> SCENE CHUNK SEARCH
              </span>
              <span className="px-2.5 py-1 bg-[#F7F4EE] dark:bg-stone-800 border border-black text-black dark:text-white flex items-center gap-1.5">
                <Layers className="w-3 h-3 text-[#00D084]" /> ZERO-SHOT MULTIMODAL
              </span>
              <span className="px-2.5 py-1 bg-[#F7F4EE] dark:bg-stone-800 border border-black text-black dark:text-white flex items-center gap-1.5">
                <Sparkles className="w-3 h-3 text-[#FFD700]" /> TEMPORAL KEYFRAMES
              </span>
            </div>
          </div>

          {/* Centered Search Bar with quick chips */}
          <SearchBar
            draftRef={searchBarState}
            initialQuery={currentQuery}
            onSearch={handleSearch}
            options={searchOptions}
            onOptionsChange={handleOptionsChange}
            isSearching={isSearching}
            compact={false}
          />

          {/* Initial State Box */}
          <div className="text-center space-y-3 max-w-xl mx-auto p-8 bg-white dark:bg-[#1A1815] border-2 border-black dark:border-[#2E2A25] shadow-[4px_4px_0px_0px_#000] font-mono">
            <p className="text-sm font-bold text-black dark:text-white uppercase">
              {t("search.system_ready", {}, "[SYSTEM READY // AWAITING QUERY]")}
            </p>
            <p className="text-xs text-stone-600 dark:text-stone-400 font-sans leading-relaxed">
              {t("search.system_ready_desc", {}, "Choose a search mode and describe a scene to search the published footage.")}
            </p>
          </div>
        </div>
      ) : (
        /* State 2: Active Workspace (2-Column Grid with Left Search Stream & Right Draft Rail) */
        <div className="space-y-4 animate-fadeIn">
          {/* Collapsible Overview Header */}
          {heroExpanded ? (
            <div className="text-center space-y-4 max-w-4xl mx-auto pt-2 pb-4 border-b border-black/10 dark:border-white/10">
              <h1 className="text-2xl sm:text-4xl font-black tracking-tight text-black dark:text-white uppercase leading-none">
                SEMANTIC SCENE <span className="text-[#FF5500]">SEARCH</span>
              </h1>
              <p className="text-stone-600 dark:text-stone-400 text-xs max-w-xl mx-auto font-medium">
                Search scene chunks using SigLIP, Qwen, caption embeddings, or two combined rankings with RRF.
              </p>
              <button
                type="button"
                onClick={() => setHeroExpanded(false)}
                className="font-mono text-[11px] text-stone-500 hover:text-black dark:hover:text-white underline cursor-pointer inline-flex items-center gap-1"
              >
                <ChevronUp className="w-3.5 h-3.5" /> {t("search.collapse_header", {}, "Collapse header")}
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 min-w-0 pb-2 border-b border-black/10 dark:border-white/10 font-mono text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <span className="font-black uppercase text-black dark:text-white">
                  {t("search.workspace", {}, "WORKSPACE")}
                </span>
                <span className="text-stone-400">•</span>
                <span className="text-stone-500 truncate max-w-md">
                  “{currentQuery}”
                </span>
              </div>
              <button
                type="button"
                onClick={() => setHeroExpanded(true)}
                className="shrink-0 text-[11px] text-stone-500 hover:text-black dark:hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <ChevronDown className="w-3 h-3" /> {t("search.show_overview", {}, "Show overview")}
              </button>
            </div>
          )}

          {/* Main 2-Column Grid: Search Stream (Left) + Draft Rail (Right) */}
          <div className={`grid grid-cols-1 gap-8 items-start ${isEngineer ? "xl:grid-cols-[minmax(0,1fr)_340px]" : ""}`}>
            {/* Left Column: Compact SearchBar + Error + Results Grid */}
            <main className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
              <div className="pt-1 pb-2">
                <SearchBar
                  draftRef={searchBarState}
                  initialQuery={currentQuery}
                  onSearch={handleSearch}
                  options={searchOptions}
                  onOptionsChange={handleOptionsChange}
                  isSearching={isSearching}
                  compact={true}
                />
              </div>

              {error && (
                <div className="p-5 bg-red-100 dark:bg-red-950/50 border-2 border-red-600 text-center space-y-1 font-mono shadow-[4px_4px_0px_0px_#000]">
                  <p className="text-sm font-black uppercase text-red-900 dark:text-red-300">
                    SEARCH UNAVAILABLE // API ERROR
                  </p>
                  <p className="text-xs text-red-700 dark:text-red-400">{error}</p>
                </div>
              )}

              {!error && (
                <SceneGrid
                  sortBy={sortBy}
                  onSortChange={setSortBy}
                  scenes={result.scenes}
                  query={currentQuery}
                  result={result}
                  searchMeta={searchMeta}
                  isSearching={isSearching}
                  isLoadingMore={isLoadingMore}
                  onLoadMore={handleLoadMore}
                />
              )}
            </main>

            {/* Permanent Draft Rail (Right Column) */}
            {isEngineer && <DraftRail
              items={draftItems}
              onRemoveItem={(id) => removeItem(id)}
              className="hidden xl:block sticky top-[var(--sticky-offset)]"
            />}
          </div>
        </div>
      )}

      {/* Floating Tray for Mobile / Tablet screens (< xl) */}
      {isEngineer && <div className="xl:hidden">
        <SelectionTray />
      </div>}
    </div>
  )
}
