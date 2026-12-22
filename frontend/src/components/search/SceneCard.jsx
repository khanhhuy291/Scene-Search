import { createPortal } from 'react-dom'
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { motion } from "framer-motion"
import {
  Play,
  Clock,
  Layers,
  ImageOff,
  Maximize,
  Sparkles,
  AlertTriangle
} from "lucide-react"
import { humanizeConcept, sceneAttributes, withTimeFragment } from "../../lib/searchApi"
import { playSegment, enforceSegmentEnd, restartSegmentOnPlay } from "../../lib/segmentPlayback"
import { useAuth } from "../../context/AuthContext"
import { useDataset } from "../../context/DatasetContext"
import { useToast } from "../../context/ToastContext"
import { attachSceneToChat, isSceneId } from "../chat/sceneAttachment"
import { SceneDownload } from './SceneDownload'

const MissingThumbnail = ({ caption }) => (
  <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-stone-900 px-6 text-center text-white font-mono">
    <ImageOff className="w-6 h-6 text-stone-500" />
    <span className="text-[10px] font-black uppercase tracking-widest text-stone-400">
      [NO THUMBNAIL RENDERED]
    </span>
    <span className="text-[11px] text-stone-300 line-clamp-3">
      {caption}
    </span>
  </div>
)

const sceneFromMoment = (scene, moment) => ({
  ...scene,
  id: moment.id,
  description: moment.caption || scene.description,
  timestamp: moment.timestamp,
  startSeconds: moment.startSeconds,
  endSeconds: moment.endSeconds,
  thumbnail: moment.thumbnail || scene.thumbnail,
  frameNo: moment.frameNo,
  ...sceneAttributes(moment),
  retrievalTags: moment.retrievalTags || [],
  previewUrl: withTimeFragment(
    scene.previewBaseUrl || scene.previewUrl,
    moment.startSeconds
  )
})

export const SceneCard = ({ scene, searchMeta = null, renderTrigger = null, allowSelection = true, selectionDisabled = false, selection = null, showRetrievalInfo = true, sourceUnavailableLabel = null }) => {
  const moments = useMemo(
    () =>
      scene.matchingMoments?.length
        ? scene.matchingMoments
        : [
            {
              id: scene.id,
              startSeconds: scene.startSeconds,
              endSeconds: scene.endSeconds,
              timestamp: scene.timestamp,
              caption: scene.description,
              thumbnail: scene.thumbnail,
              frameNo: scene.frameNo,
              ...sceneAttributes(scene),
              retrievalTags: scene.retrievalTags || [],
              isPrimary: true,
              relevance: "best match"
            }
          ],
    [scene]
  )

  const initialMomentId = (moments.find(moment => moment.id === scene.id) || moments.find(moment => moment.isPrimary) || moments[0])?.id
  const [showPlayerModal, setShowPlayerModal] = useState(false)
  const [activeMomentId, setActiveMomentId] = useState(initialMomentId)
  const [thumbFailed, setThumbFailed] = useState(false)
  const [videoFailed, setVideoFailed] = useState(false)
  const [videoLoading, setVideoLoading] = useState(true)
  const videoRef = useRef(null)
  const { isEngineer, token } = useAuth()
  const { addItem, removeItem, isSelected, activeDraft } = useDataset()
  const { addToast } = useToast()

  const activeMoment = moments.find((m) => m.id === activeMomentId) || moments.find((m) => m.isPrimary) || moments[0]
  const attributes = sceneAttributes(scene)
  const activeAttributes = sceneAttributes(activeMoment)
  const activeAttributeLabel = [
    activeAttributes.timeOfDay, activeAttributes.weather, activeAttributes.sceneType
  ].filter(Boolean).join(" · ")
  const containsMoment = selection?.isSelected || isSelected
  const selectionName = selection ? "DATASET" : "DRAFT"
  const videoSelectionIds = (selection?.items || activeDraft?.items || [])
    .filter((item) => item.videoId === scene.videoId)
    .map((item) => item.id)
  const selected = allowSelection && (videoSelectionIds.length > 0 || containsMoment(scene.id))
  const activeSelected = allowSelection && activeMoment ? containsMoment(activeMoment.id) : false

  const selectionActionLabel = activeSelected ? `REMOVE FROM ${selectionName}` : `ADD TO ${selectionName}`

  const matchedKf = scene.keyframesMatched || moments.length || 1

  useEffect(() => {
    setThumbFailed(false)
    setVideoFailed(false)
  }, [scene.id, scene.thumbnail])

  useEffect(() => {
    if (showPlayerModal) {
      setActiveMomentId(initialMomentId)
      setVideoFailed(false)
      setVideoLoading(true)
    }
  }, [showPlayerModal, initialMomentId])

  const seekToMoment = useCallback((moment) => {
    const video = videoRef.current
    if (!video || !moment) return
    const apply = () => {
      playSegment(video, moment.startSeconds, moment.endSeconds)
    }
    if (video.readyState >= 1) apply()
    else video.addEventListener("loadedmetadata", apply, { once: true })
  }, [])

  const selectMoment = useCallback((moment) => {
    setActiveMomentId(moment.id)
    setVideoLoading(true)
    seekToMoment(moment)
  }, [seekToMoment])

  const handleToggleMoment = useCallback((e, moment = null) => {
    e?.stopPropagation?.()
    if (!allowSelection || selectionDisabled) return
    if (!isEngineer) {
      addToast("Sign in with an engineer account to save to dataset draft", "info")
      return
    }
    try {
      const target = moment ? sceneFromMoment(scene, moment) : scene
      if (selection) {
        selection.onToggle(target, searchMeta || {})
        return
      }
      if (isSelected(target.id)) {
        removeItem(target.id)
        addToast("Removed from draft", "info")
      } else {
        addItem(target, searchMeta || {})
        addToast("Added moment to draft", "success")
      }
    } catch (err) {
      addToast(err.message, "error")
    }
  }, [addItem, addToast, allowSelection, isEngineer, isSelected, removeItem, scene, searchMeta, selectionDisabled, selection])

  // Arrow keys select a moment; A toggles its selection.
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        setShowPlayerModal(false)
        return
      }
      if (showPlayerModal) {
        const currentIdx = moments.findIndex((m) => m.id === activeMomentId)
        if (e.key === "ArrowRight" && moments.length > 1) {
          e.preventDefault()
          const nextIdx = (currentIdx + 1) % moments.length
          selectMoment(moments[nextIdx])
        } else if (e.key === "ArrowLeft" && moments.length > 1) {
          e.preventDefault()
          const prevIdx = (currentIdx - 1 + moments.length) % moments.length
          selectMoment(moments[prevIdx])
        } else if (e.key.toLowerCase() === "a" && allowSelection && !selectionDisabled) {
          e.preventDefault()
          handleToggleMoment(e, activeMoment)
        }
      }
    }
    if (showPlayerModal) {
      window.addEventListener("keydown", handleKeyDown)
    }
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [showPlayerModal, moments, activeMomentId, activeMoment, allowSelection, selectionDisabled, selectMoment, handleToggleMoment])

  const handleLoadedMetadata = () => {
    if (activeMoment) seekToMoment(activeMoment)
  }

  const handleToggleFullscreen = (e) => {
    e.stopPropagation()
    const video = videoRef.current
    if (video) {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {})
      } else if (video.requestFullscreen) {
        video.requestFullscreen().catch(() => {})
      } else if (video.webkitRequestFullscreen) {
        video.webkitRequestFullscreen()
      }
    }
  }

  const openModal = () => setShowPlayerModal(true)

  const handleCardKeyDown = (e) => {
    if (e.target !== e.currentTarget) return
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault()
      openModal()
    }
  }



  const attachToken = (url) => {
    if (!url || !token) return url
    return url.includes("?") ? `${url}&token=${encodeURIComponent(token)}` : `${url}?token=${encodeURIComponent(token)}`
  }

  const rawPlayerSrc =
    scene.previewBaseUrl ||
    (scene.previewUrl ? scene.previewUrl.split("#")[0] : null)
  const playerSrc = attachToken(rawPlayerSrc)

  return (
    <>
      {renderTrigger ? renderTrigger(openModal) : <motion.article
        layout
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ duration: 0.2 }}
        tabIndex={0}
        onClick={openModal}
        onKeyDown={handleCardKeyDown}
        aria-label={`Result ${scene.rank}: ${scene.description.slice(0, 80)}`}
        className={`bg-white dark:bg-[#1A1815] border-2 border-black dark:border-[#2E2A25] shadow-[4px_4px_0px_0px_#000] dark:shadow-[4px_4px_0px_0px_#FF5500] hover:shadow-[6px_6px_0px_0px_#FF5500] hover:-translate-x-0.5 hover:-translate-y-0.5 cursor-pointer flex flex-1 flex-col min-w-0 group relative outline-none transition-all duration-150 font-mono select-none ${
          selected ? "ring-2 ring-[#00D084]" : ""
        }`}
      >
        {/* Video Thumbnail Area */}
        <div className="relative aspect-video w-full shrink-0 overflow-hidden bg-black border-b-2 border-black dark:border-[#2E2A25]">
          {scene.thumbnail && !thumbFailed ? (
            <img
              src={attachToken(scene.thumbnail)}
              alt={scene.description.slice(0, 120)}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
              loading="lazy"
              onError={() => setThumbFailed(true)}
            />
          ) : (
            <MissingThumbnail caption={scene.description} />
          )}

          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-80" />

          {/* Hover Play Indicator */}
          <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-black/40 backdrop-blur-[2px]">
            <div className="w-12 h-12 bg-black text-white border-2 border-white flex items-center justify-center shadow-[2px_2px_0px_0px_#FF5500] scale-90 group-hover:scale-100 transition-transform">
              <Play className="w-5 h-5 fill-current ml-0.5 text-[#FF5500]" />
            </div>
          </div>

          {/* Top Rank Badge */}
          <div className="absolute top-2.5 left-2.5 px-2 py-0.5 bg-black/90 text-white border border-white/40 font-mono text-[11px] font-bold">
            #{scene.rank}
          </div>

          {/* Timestamp Badge */}
          <div className="absolute bottom-2.5 left-2.5 px-2 py-0.5 bg-black/90 text-white border border-white/40 font-mono text-[10px] font-bold flex items-center gap-1">
            <Clock className="w-2.5 h-2.5 text-[#FF5500]" />
            <span>{scene.timestamp}</span>
          </div>

          {/* Kept indicator */}
          {selected && (
            <div className="absolute top-2.5 right-2.5 px-2.5 py-0.5 bg-[#00D084] text-black font-mono text-[10px] font-black uppercase border border-black shadow-[1.5px_1.5px_0px_0px_#000]">
              IN {selectionName}
            </div>
          )}
        </div>

        {/* Content Body */}
        <div className="p-4 flex-1 flex flex-col gap-3">
          <div className="space-y-2">
            {/* Retrieved chunk count */}
            {showRetrievalInfo && <div className="flex items-center gap-2 font-mono text-[10px] text-stone-500 dark:text-stone-400">
              <span>{matchedKf} chunks above cutoff</span>
            </div>}
            {sourceUnavailableLabel && <p role="status" className="flex items-center gap-1.5 border border-amber-600 bg-amber-100 dark:bg-amber-950/50 px-2 py-1 text-[10px] font-bold text-amber-900 dark:text-amber-300">
              <AlertTriangle aria-hidden="true" className="w-3 h-3 shrink-0" />{sourceUnavailableLabel}
            </p>}

            {/* Caption */}
            <p
              title={activeMoment.caption || scene.description}
              className="text-xs font-sans text-stone-800 dark:text-stone-200 line-clamp-2 leading-relaxed h-[2lh] break-words"
            >
              {activeMoment.caption || scene.description}
            </p>
            {activeMoment.evidence && (
              <details className="mt-2 text-xs">
                <summary>Observation evidence · {activeMoment.evidence.status}</summary>
                {activeMoment.evidence.timestamp_ms != null && (
                  <p>Frame {activeMoment.evidence.frame_index} · {activeMoment.evidence.timestamp_ms / 1000}s</p>
                )}
                <ul>{activeMoment.evidence.conditions.map(({ condition, status, timestamps_ms, evidence_text }, index) => (
                  <li key={index}>
                    {condition.kind} · {condition.concept}{condition.minimum_count ? ` ≥ ${condition.minimum_count}` : ''} · {status}
                    {timestamps_ms?.length > 0 && <span> · {timestamps_ms.map(value => `${value / 1000}s`).join(" → ")}</span>}
                    {evidence_text && <p className="text-stone-500">{evidence_text}</p>}
                  </li>
                ))}</ul>
              </details>
            )}

            {/* Chips: Confirmed & Metadata */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {(scene.confirmed || []).slice(0, 2).map((concept) => (
                <span
                  key={`c-${concept}`}
                  className="px-2 py-0.5 bg-[#00D084]/15 border border-[#00D084] text-stone-900 dark:text-emerald-300 text-[10px] font-mono font-bold uppercase"
                >
                  ✓ {humanizeConcept(concept)}
                </span>
              ))}
              {scene.denied?.length > 0 && (
                <span className="px-2 py-0.5 bg-amber-500/15 border border-amber-500 text-amber-900 dark:text-amber-300 text-[10px] font-mono font-bold uppercase flex items-center gap-1">
                  <AlertTriangle className="w-2.5 h-2.5 text-amber-500" />
                  <span>{scene.denied.length} contradicting</span>
                </span>
              )}
              {(attributes.timeOfDay || attributes.weather) && (
                <span className="px-2 py-0.5 bg-stone-100 dark:bg-stone-800/80 border border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 text-[10px] font-mono uppercase">
                  {[attributes.timeOfDay, attributes.weather].filter(Boolean).join(" · ")}
                </span>
              )}
            </div>
          </div>

          {/* Action Row */}
          <div className="mt-auto pt-2 border-t border-stone-200 dark:border-stone-800 grid grid-cols-2 items-stretch gap-2">
            {isSceneId(activeMoment.id) && (
              <button type="button" className={`scene-button scene-button-sm scene-button-secondary min-w-0 ${isEngineer && allowSelection && (!selection || activeSelected) ? '' : 'col-start-2'}`} onClick={(event) => {
                event.stopPropagation()
                attachSceneToChat(activeMoment.id, searchMeta)
              }}><span className="min-w-0">Analyze this scene</span></button>
            )}
            {isEngineer && allowSelection && (!selection || activeSelected) && (
              <button
                type="button"
                onClick={(e) => handleToggleMoment(e, activeMoment)}
                disabled={selectionDisabled}
                aria-pressed={activeSelected}
                className={`scene-button scene-button-sm min-w-0 col-start-2 ${activeSelected ? "scene-button-danger" : "scene-button-secondary"}`}
              >
                <span className="min-w-0">{selectionActionLabel}</span>
              </button>
            )}
          </div>
        </div>
      </motion.article>}

      {/* Redesigned Video Modal Inspector */}
      {showPlayerModal && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Video player for ${scene.videoId}`}
          onClick={() => setShowPlayerModal(false)}
          className="search-workspace fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/85 backdrop-blur-sm animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-[94vw] max-w-4xl bg-[#FDFCF7] dark:bg-[#141210] border-3 border-black dark:border-[#2E2A25] shadow-[8px_8px_0px_0px_#000] dark:shadow-[8px_8px_0px_0px_#FF5500] flex flex-col max-h-[92vh] overflow-hidden font-mono"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 bg-black text-white border-b-2 border-black dark:border-[#2E2A25] shrink-0">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                  <span className="text-stone-300">Video ID</span>
                  <code className="break-all text-stone-300">{scene.videoId}</code>
                </div>
                {isSceneId(activeMoment.id) && <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <span className="font-bold">Scene ID</span>
                  <code className="break-all font-black text-[#FF5500]">{activeMoment.id}</code>
                </div>}
                <p className="text-stone-300 text-[11px] font-mono">
                  {Number.isInteger(activeMoment.frameNo) && activeMoment.frameNo >= 0 && <>frame {activeMoment.frameNo} · </>}{activeMoment.timestamp}{showRetrievalInfo && ` · ${matchedKf} chunks above cutoff`}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 ml-3">
                <SceneDownload key={activeMoment.id} scene={scene} moment={activeMoment} />
                <button
                  type="button"
                  onClick={handleToggleFullscreen}
                  className="scene-button scene-button-sm scene-button-secondary hidden sm:flex"
                  title="Fullscreen"
                >
                  <Maximize className="w-3 h-3 text-[#FF5500]" />
                  <span>FULLSCREEN</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPlayerModal(false)}
                  className="scene-button scene-button-sm scene-button-secondary"
                >
                  ESC · CLOSE
                </button>
              </div>
            </div>

            {/* Scrollable Modal Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {sourceUnavailableLabel && <p role="status" className="flex items-center gap-2 border-2 border-amber-600 bg-amber-100 dark:bg-amber-950/50 p-3 text-xs text-amber-900 dark:text-amber-300">
                <AlertTriangle aria-hidden="true" className="w-4 h-4 shrink-0" />{sourceUnavailableLabel}
              </p>}
              {/* VIDEO STAGE */}
              <div className="w-full h-[260px] sm:h-[340px] md:h-[400px] bg-black border-2 border-black overflow-hidden relative flex items-center justify-center shrink-0">
                {playerSrc && !videoFailed ? (
                  <>
                    {videoLoading && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/60 backdrop-blur-sm z-20 pointer-events-none gap-2">
                        <div className="flex items-center gap-2 px-3.5 py-1.5 bg-black border-2 border-[#FF5500] text-[#FF5500] font-mono text-xs font-black shadow-[2px_2px_0px_0px_#000] animate-pulse">
                          <div className="w-3.5 h-3.5 border-2 border-[#FF5500] border-t-transparent rounded-full animate-spin" />
                          <span>STREAMING VIDEO FEED...</span>
                        </div>
                      </div>
                    )}
                    <video
                      key={`${scene.videoId}_${activeMoment.id}`}
                      ref={videoRef}
                      src={playerSrc}
                      poster={attachToken(activeMoment.thumbnail || scene.thumbnail) || undefined}
                      controls
                      autoPlay
                      preload="metadata"
                      playsInline
                      onLoadedMetadata={handleLoadedMetadata}
                      onTimeUpdate={(e) => enforceSegmentEnd(e.currentTarget, activeMoment.startSeconds, activeMoment.endSeconds)}
                      onSeeked={(e) => enforceSegmentEnd(e.currentTarget, activeMoment.startSeconds, activeMoment.endSeconds)}
                      onPlay={(e) => restartSegmentOnPlay(e.currentTarget, activeMoment.startSeconds, activeMoment.endSeconds)}
                      onCanPlay={() => setVideoLoading(false)}
                      onPlaying={() => setVideoLoading(false)}
                      onWaiting={() => setVideoLoading(true)}
                      onError={() => {
                        setVideoLoading(false)
                        setVideoFailed(true)
                      }}
                      className="w-full h-full object-contain bg-black"
                    />
                  </>
                ) : activeMoment.thumbnail || scene.thumbnail ? (
                  <div className="w-full h-full relative flex items-center justify-center bg-stone-950">
                    <img
                      src={attachToken(activeMoment.thumbnail || scene.thumbnail)}
                      alt=""
                      className="w-full h-full object-contain"
                    />
                    <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
                      <div className="px-2.5 py-1 bg-black/90 border border-[#FF5500] text-white font-mono text-[11px] uppercase font-black tracking-wider">
                        [KEYFRAME PREVIEW // VIDEO STREAM FALLBACK]
                      </div>
                      {playerSrc && (
                        <button
                          type="button"
                          onClick={() => {
                            setVideoFailed(false)
                            setVideoLoading(true)
                          }}
                          className="scene-button scene-button-sm scene-button-primary"
                        >
                          RETRY VIDEO ↻
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="w-full h-full flex items-center justify-center">
                    <MissingThumbnail caption={activeMoment.caption} />
                  </div>
                )}
              </div>

              {/* FILMSTRIP OF MATCHED MOMENTS */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono font-black uppercase text-stone-600 dark:text-stone-400">
                  <span className="flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[#FF5500]" />
                    {showRetrievalInfo ? "RETRIEVED CHUNKS INSIDE THIS VIDEO" : "SAVED MOMENTS IN THIS VIDEO"} ({moments.length})
                  </span>
                  <span className="text-stone-400 font-normal">← → keys to step</span>
                </div>

                <div className="flex gap-2 overflow-x-auto pb-2 pt-1">
                  {moments.map((moment, idx) => {
                    const isActive = moment.id === activeMoment.id
                    const inSelection = allowSelection && containsMoment(moment.id)
                    return (
                      <button
                        key={moment.id || idx}
                        type="button"
                        onClick={() => selectMoment(moment)}
                        className={`flex-shrink-0 w-28 aspect-video relative border-2 bg-stone-900 rounded-[2px] overflow-hidden transition-all cursor-pointer ${
                          isActive
                            ? "border-[#FF5500] ring-2 ring-[#FF5500] shadow-[2px_2px_0px_0px_#FF5500]"
                            : "border-black/50 dark:border-white/20 hover:border-black dark:hover:border-white opacity-70 hover:opacity-100"
                        }`}
                        title={`Moment at ${moment.timestamp}: ${moment.caption?.slice(0, 60)}`}
                      >
                        {moment.thumbnail ? (
                          <img
                            src={attachToken(moment.thumbnail)}
                            alt=""
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[10px] text-white">
                            {moment.timestamp}
                          </div>
                        )}
                        <span className="absolute bottom-0 left-0 px-1.5 py-0.5 bg-black/85 text-white font-mono text-[9px] font-bold">
                          {moment.timestamp}
                        </span>
                        {moment.isPrimary && (
                          <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[#FF5500]" title="Primary match" />
                        )}
                        {inSelection && (
                          <span className="absolute top-1 left-1 px-1 bg-[#00D084] text-black text-[8px] font-bold">
                            IN {selectionName}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* CAPTION & DESCRIPTION */}
              <div className="p-4 bg-white dark:bg-stone-900 border-2 border-black dark:border-[#2E2A25] shadow-[3px_3px_0px_0px_#000] space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-black uppercase text-[#FF5500]">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>CHUNK CAPTION & METADATA</span>
                  {showRetrievalInfo && Object.keys(activeMoment.similarityScores || {}).length > 0 && <span className="text-[10px] normal-case">
                    Cosine: {Object.entries(activeMoment.similarityScores).map(([name, value]) => `${name} ${Number(value).toFixed(3)}`).join(' · ')}
                  </span>}
                </div>
                <p className="text-sm font-sans font-medium text-stone-900 dark:text-stone-100 leading-relaxed">
                  {activeMoment.caption || scene.description}
                </p>
              </div>

              {/* ATTRIBUTE TAGS */}
              <div className="flex flex-wrap gap-2 text-xs font-mono">
                {activeAttributeLabel && (
                  <span className="px-2.5 py-1 bg-[#F7F4EE] dark:bg-stone-800 border border-black dark:border-stone-700 uppercase">
                    {activeAttributeLabel}
                  </span>
                )}
                {(activeMoment.retrievalTags || []).map((tag) => (
                  <span
                    key={tag}
                    className="px-2 py-0.5 bg-white dark:bg-stone-800 border border-black/30 dark:border-stone-700 text-stone-600 dark:text-stone-300 text-[11px]"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            </div>

            {/* Footer */}
            <div className="px-4 py-3 bg-[#F7F4EE] dark:bg-[#1A1815] border-t-2 border-black dark:border-[#2E2A25] flex items-center justify-between gap-3 shrink-0">
              {allowSelection && (!selection || activeSelected) && <span className="text-[11px] text-stone-500 font-sans hidden sm:inline">
                Press <kbd className="px-1 py-0.5 bg-white dark:bg-stone-800 border border-black text-[10px] font-mono font-bold">A</kbd> to {activeSelected ? "remove from" : "add to"} {selectionName.toLowerCase()} · <kbd className="px-1 py-0.5 bg-white dark:bg-stone-800 border border-black text-[10px] font-mono font-bold">←</kbd> <kbd className="px-1 py-0.5 bg-white dark:bg-stone-800 border border-black text-[10px] font-mono font-bold">→</kbd> to step
              </span>}

              <div className="flex flex-wrap items-center gap-2 ml-auto">
                {isSceneId(activeMoment.id) && (
                  <button type="button" className="scene-button scene-button-secondary" onClick={() => {
                    setShowPlayerModal(false)
                    attachSceneToChat(activeMoment.id, searchMeta)
                  }}>Analyze this scene</button>
                )}
                {isEngineer && allowSelection && (!selection || activeSelected) && (
                  <button
                    type="button"
                    onClick={(e) => handleToggleMoment(e, activeMoment)}
                    disabled={selectionDisabled}
                    aria-pressed={activeSelected}
                    className={`scene-button ${activeSelected ? "scene-button-danger" : "scene-button-primary"}`}
                  >
                    <span>{selectionActionLabel}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowPlayerModal(false)}
                  className="scene-button scene-button-secondary"
                >
                  CLOSE
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  )
}
