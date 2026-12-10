import React from 'react'
import { Clock, Layers } from 'lucide-react'

export const QueryInterpretationStrip = ({ query = '', result }) => {
  if (!result) return null
  return (
    <div className="bg-white dark:bg-[#1A1815] border-2 border-black dark:border-[#2E2A25] p-4 font-mono text-xs space-y-3">
      <p className="font-bold text-black dark:text-white">“{result.interpretedQuery || query}”</p>
      <div className="flex flex-wrap items-center gap-3 text-stone-600 dark:text-stone-300">
        <span>{result.totalVideos} videos · {result.totalChunks ?? result.totalKeyframes} chunks above cutoff</span>
        <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{Math.round(result.tookMs)} ms</span>
        <span className="flex items-center gap-1"><Layers className="w-3 h-3" />{result.signalsUsed?.join(' + ')}</span>
        <span>Minimum cosine: {result.similarityFloor ?? 'server default'}</span>
      </div>
      {result.strategy === 'agentic' && result.plan ? (
        <div className="space-y-1">
          <p className="font-bold">Conditions checked at the same sampled instant</p>
          <ul>{result.plan.conditions.map((condition, index) => (
            <li key={index}>{condition.kind} · {condition.concept}</li>
          ))}</ul>
        </div>
      ) : <p className="text-stone-500">Chunks pass the cutoff in at least one selected tower; matches are similarity-based, not verified facts.</p>}
    </div>
  )
}
