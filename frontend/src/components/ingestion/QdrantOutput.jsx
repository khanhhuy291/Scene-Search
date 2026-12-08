import React from 'react'
import { Copy } from 'lucide-react'
import { useToast } from '../../context/ToastContext'

export const QdrantOutput = ({ job }) => {
  const { addToast } = useToast()
  const artifacts = job.result?.qdrant
  const videoId = artifacts?.video_id || job.result?.video_id || job.video_id
  const copy = async (value) => {
    try {
      await navigator.clipboard.writeText(value)
      addToast('Copied to clipboard', 'success')
    } catch {
      addToast('Could not copy automatically. Select and copy the text below.', 'info')
    }
  }
  if (!videoId) return null
  const must = [{ key: 'video_id', match: { value: videoId } }]
  if (artifacts?.ingestion_run_id) must.push({ key: 'ingestion_run_id', match: { value: artifacts.ingestion_run_id } })
  const query = JSON.stringify({ filter: { must }, limit: 100, with_payload: true, with_vector: false }, null, 2)
  return <div className="border-t-2 border-black pt-4 space-y-3 min-w-0 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-[10px] font-black uppercase tracking-wider text-stone-500">QDRANT REFERENCES</h3>
      <a href="http://localhost:6333/dashboard" target="_blank" rel="noreferrer" className="text-[10px] font-bold underline uppercase">Open local Qdrant</a>
    </div>
    <div className="flex items-center gap-2"><span className="text-stone-500 shrink-0 font-bold text-[10px]">VIDEO ID</span><code className="break-all select-all">{videoId}</code><button type="button" aria-label="Copy video ID" onClick={() => copy(videoId)} className="shrink-0 hover:text-[#FF5500]"><Copy className="w-3.5 h-3.5" /></button></div>
    {(artifacts?.collections || []).map((collection) => <div key={collection.name} className="flex flex-wrap justify-between gap-2 text-[11px]">
      <span><code className="font-bold">{collection.name}</code><span className="text-stone-500"> · {collection.point_ids.length} points</span></span>
      <button type="button" onClick={() => copy(collection.point_ids.join('\n'))} className="font-bold underline hover:text-[#FF5500]">Copy point IDs — {collection.name}</button>
    </div>)}
    <details className="text-[11px]">
      <summary className="font-bold cursor-pointer uppercase">View point IDs and Qdrant filter</summary>
      <div className="space-y-3 mt-3">
        {artifacts?.ingestion_run_id && <p className="break-all text-stone-500">Ingestion run: <code className="select-all">{artifacts.ingestion_run_id}</code></p>}
        {(artifacts?.collections || []).map((collection) => <div key={collection.name} className="space-y-1">
          <p className="font-bold">{collection.name}</p>
          <textarea aria-label={`Point IDs ${collection.name}`} readOnly value={collection.point_ids.join('\n')} rows={3} className="w-full p-2 border-2 border-black bg-[#F7F4EE] dark:bg-stone-900 font-mono text-[11px]" />
          <p className="text-stone-500">Console: <code>POST /collections/{collection.name}/points/scroll</code></p>
        </div>)}
        {!artifacts && <p className="text-stone-500">Point IDs are unavailable for this older job. Use the video filter in its collection.</p>}
        <div className="flex justify-between"><strong>Video / ingestion run filter</strong><button type="button" className="underline" onClick={() => copy(query)}>Copy filter</button></div>
        <pre className="p-2 bg-[#F7F4EE] dark:bg-stone-900 border border-black/20 overflow-auto">{query}</pre>
      </div>
    </details>
  </div>
}
