import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, Check, MessageCircle, Plus, Send, Trash2, X } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useDataset } from '../../context/DatasetContext'
import { reviewSceneApi, sendChatMessageApi } from '../../api/chat'
import { formatTimestamp, withTimeFragment } from '../../lib/searchApi'
import { enforceSegmentEnd, restartSegmentOnPlay } from '../../lib/segmentPlayback'
import { initialQuestions, followupQuestions } from './suggestedQuestions'
import { isSceneId, parseSceneMessage, SCENE_ATTACHMENT_EVENT } from './sceneAttachment'

const ROUTES = new Set(['/auth', '/search', '/datasets/draft', '/datasets', '/ingest', '/admin'])
const sceneModes = [
  { id: 'quick', label: 'Quick view' },
  { id: 'motion', label: 'Motion' },
  { id: 'query', label: 'Check query' }
]
const sceneStatus = {
  no_frames: 'No verified anonymized images are available for this scene.',
  insufficient_evidence: 'The sampled images do not provide enough evidence to confirm this answer.',
  unavailable: 'Image analysis is temporarily unavailable. The stored caption is shown above.',
  busy: 'Another scene is being analyzed. Try again in a moment.',
  rate_limited: 'NVIDIA is limiting requests. Try again later.'
}
const sceneFailure = {
  not_configured: () => 'NVIDIA analysis is unavailable in this deployment.',
  provider_auth: provider => `${provider} rejected the configured API credentials. Ask an administrator to check the connection.`,
  provider_unavailable: provider => `${provider} is temporarily unavailable. Your query is ready to retry.`,
  provider_rejected: provider => `${provider} rejected this analysis request. Try again with Quick view.`,
  timeout: () => 'The analysis timed out. Your query is ready to retry.'
}

const queryVerdicts = {
  supported: 'All conditions supported by the samples',
  contradicted: 'At least one condition contradicted',
  unconfirmed: 'Full match unconfirmed'
}

const conditionLabels = {
  supported: ['Supported', 'text-emerald-800'],
  contradicted: ['Contradicted', 'text-red-800'],
  unconfirmed: ['Unconfirmed', 'text-amber-800']
}

function SceneEvidence({ seconds, canPlay, onOpenPlayback }) {
  if (!seconds.length) return null
  if (!canPlay) return <p className="text-xs text-stone-600">Evidence: {seconds.map(t => `${t.toFixed(2)} s`).join(', ')}</p>
  return <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
    <span>Evidence</span>
    {seconds.map(second => <button key={second} type="button" onClick={() => onOpenPlayback(second)} className="border border-stone-300 px-2 py-1 font-mono hover:border-orange-500">{second.toFixed(2)} s</button>)}
  </div>
}

function SceneReview({ scene, analysis, onDetach, onOpenPlayback, loading, hasSession, draftAction }) {
  const usedGemini = analysis?.analysis_provider === 'gemini'
  const failureText = sceneFailure[analysis?.failure_reason]?.(usedGemini ? 'Gemini' : 'NVIDIA')
  return <div className="space-y-2 text-sm">
    <div className="flex items-center justify-between gap-2">
      <h3 className="font-bold">Attached scene</h3>
      <button type="button" onClick={onDetach} className="border border-stone-400 px-2 py-1 text-xs">Detach scene</button>
    </div>
    {!hasSession && <Link to="/auth" className="underline">Sign in to review this scene</Link>}
    {loading && !scene && <p role="status">Loading scene details…</p>}
    {scene && <div className="space-y-2 border border-stone-300 bg-white p-3">
      <div className="flex items-start gap-3">
        {scene.thumbnail_url && <img src={scene.thumbnail_url} alt="Anonymized scene thumbnail" className="h-16 w-24 object-cover" />}
        <div>
          <p className="font-mono text-xs">{scene.start_s.toFixed(2)}–{scene.end_s.toFixed(2)} s</p>
          {scene.playback_url && <button type="button" onClick={() => onOpenPlayback(scene.start_s)} className="text-xs font-semibold underline">Open scene</button>}
        </div>
      </div>
      <p className="text-xs font-bold">Stored caption</p>
      <p className="whitespace-pre-wrap">{scene.caption || 'No caption is available for this scene.'}</p>
      {draftAction && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-200 pt-2">{draftAction}</div>}
    </div>}
    {analysis?.status === 'analyzed' && <div className="space-y-2 border-l-2 border-orange-500 bg-white p-3">
      {analysis.question && <p className="text-xs font-semibold break-words">{analysis.question}</p>}
      <p className="text-xs font-bold">{analysis.query_check ? 'Query check' : analysis.analysis_mode === 'motion' ? 'Motion analysis' : 'Image analysis'} · {analysis.frame_count} {analysis.frame_count === 1 ? 'image' : 'images'}</p>
      {usedGemini && <p className="text-xs text-stone-600">Analyzed with Gemini backup</p>}
      {analysis.query_check ? <>
        <p className="font-semibold">{queryVerdicts[analysis.query_check.verdict]}</p>
        <ul className="space-y-2" aria-label="Query conditions">
          {analysis.query_check.conditions.map(({ condition, status, observation, evidence_seconds }, index) => <li key={`${index}-${condition}`} className="space-y-1 border-t border-stone-200 py-2">
            <p className={`text-xs font-semibold ${conditionLabels[status][1]}`}>{conditionLabels[status][0]}</p>
            <p className="font-semibold break-words">{condition}</p>
            {observation && <p className="break-words">{observation}</p>}
            <SceneEvidence seconds={evidence_seconds} canPlay={scene?.playback_url} onOpenPlayback={onOpenPlayback} />
          </li>)}
        </ul>
      </> : <>
        <p className="whitespace-pre-wrap break-words">{analysis.answer}</p>
        <SceneEvidence seconds={analysis.evidence_seconds} canPlay={scene?.playback_url} onOpenPlayback={onOpenPlayback} />
        {analysis.uncertain && <p className="text-xs text-amber-800">Some details could not be confirmed from the sampled images.</p>}
      </>}
    </div>}
    {analysis && sceneStatus[analysis.status] && <p role="status" className="text-xs text-amber-800">
      {failureText
        || (analysis.status === 'rate_limited' && usedGemini ? 'Gemini has reached its request limit. Open the scene or try again later.' : null)
        || (analysis.status === 'no_frames' && analysis.analysis_mode === 'motion' ? 'An anonymized frame sequence could not be prepared for this scene.' : sceneStatus[analysis.status])}
    </p>}
  </div>
}

function ScenePlayback({ scene, from, onBack }) {
  const handleBounds = event => enforceSegmentEnd(event.currentTarget, scene.start_s, scene.end_s)

  return <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
    <div className="flex items-center justify-between gap-2">
      <button type="button" autoFocus onClick={onBack} className="inline-flex items-center gap-2 border border-stone-400 px-2 py-1 text-sm font-semibold hover:border-orange-500">
        <ArrowLeft size={16} aria-hidden="true" /> Back to chat
      </button>
      <p className="font-mono text-xs">{scene.start_s.toFixed(2)}–{scene.end_s.toFixed(2)} s</p>
    </div>
    <video aria-label="Scene preview" src={withTimeFragment(scene.playback_url, from, scene.end_s)} poster={scene.thumbnail_url || undefined} controls playsInline preload="metadata"
      onLoadedMetadata={handleBounds} onSeeked={handleBounds} onTimeUpdate={handleBounds}
      onPlay={event => restartSegmentOnPlay(event.currentTarget, scene.start_s, scene.end_s)}
      className="aspect-video w-full bg-black object-contain" />
  </div>
}

function StatusCard({ status }) {
  if (!status) return null
  return <div className="mt-3 border border-stone-300 p-3 text-xs" aria-label="Live system status">
    <p className="font-bold">Live system status</p>
    <p>Videos available for search: {status.published_videos ?? 'Unavailable'}</p>
    <p>Embedding: {status.embedding_state ?? 'Unavailable'}</p>
    {status.pending_tasks !== null && status.pending_tasks !== undefined && <p>Pending or processing tasks: {status.pending_tasks}</p>}
    <p className="mt-1 text-stone-500">Checked at {new Date(status.checked_at).toLocaleString('en-US')}</p>
    {status.unavailable?.length > 0 && <p>Some status values could not be read. This does not mean a service has stopped.</p>}
  </div>
}

const ACTION_LABELS = {
  '/auth': 'Sign in',
  '/search': 'Open Search',
  '/datasets/draft': 'Open Dataset Draft',
  '/datasets': 'Open Datasets',
  '/ingest': 'Open Ingestion',
  '/admin': 'Open Admin'
}

export function ChatWidget() {
  const { token, user, logout } = useAuth()
  const { addItem, isSelected, ready: draftReady } = useDataset()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState([])
  const [queryContext, setQueryContext] = useState(null)
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [attachment, setAttachment] = useState(null)
  const [scene, setScene] = useState(null)
  const [analysis, setAnalysis] = useState(null)
  const [sceneLoading, setSceneLoading] = useState(false)
  const [sceneMode, setSceneMode] = useState('quick')
  const [playbackFrom, setPlaybackFrom] = useState(null)
  const showPlayback = playbackFrom !== null
  const requestRef = useRef(null)
  const endRef = useRef(null)
  const inputRef = useRef(null)
  const canSubmitMessage = !attachment || parseSceneMessage(input).ids.length > 0
  const latest = messages.at(-1)
  const followups = !loading && !error && latest?.role === 'assistant'
    ? followupQuestions(latest.response, user?.role, messages.filter(message => message.role === 'user').map(message => message.content))
    : null
  const followupTitle = followups?.kind === 'other' ? 'You can also ask' : 'Related questions'

  useEffect(() => () => requestRef.current?.abort(), [])
  // Answers and status belong to the current authenticated session only.
  useEffect(() => {
    requestRef.current?.abort()
    requestRef.current = null
    setMessages([])
    setQueryContext(null)
    setInput('')
    setLoading(false)
    setError('')
    setAttachment(null)
    setScene(null)
    setAnalysis(null)
    setPlaybackFrom(null)
    setSceneMode('quick')
  }, [token])
  const openScene = useCallback((id, question = '', searchMeta = null) => {
    requestRef.current?.abort()
    requestRef.current = null
    setLoading(false)
    setScene(null)
    setAnalysis(null)
    setPlaybackFrom(null)
    setSceneMode('quick')
    setInput(question)
    setError('')
    setAttachment({ id, searchMeta })
    setOpen(true)
  }, [])
  useEffect(() => {
    const listen = ({ detail }) => {
      if (isSceneId(detail?.id)) openScene(detail.id, detail.searchMeta?.query?.trim().slice(0, 2000), detail.searchMeta)
    }
    window.addEventListener(SCENE_ATTACHMENT_EVENT, listen)
    return () => window.removeEventListener(SCENE_ATTACHMENT_EVENT, listen)
  }, [openScene])
  useEffect(() => {
    if (!attachment || !token || !open) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      controller.abort()
      setError('Loading the scene took too long. Open the scene again to retry.')
      setSceneLoading(false)
    }, 15000)
    setSceneLoading(true)
    reviewSceneApi({ sceneId: attachment.id, token, signal: controller.signal })
      .then(details => { if (!controller.signal.aborted) setScene(details) })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message) })
      .finally(() => {
        clearTimeout(timer)
        if (!controller.signal.aborted) setSceneLoading(false)
      })
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [attachment, token, open])
  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])
  useEffect(() => { endRef.current?.scrollIntoView?.({ behavior: 'smooth' }) }, [messages, loading])

  function cancel() {
    requestRef.current?.abort()
    requestRef.current = null
    setLoading(false)
  }
  function close() {
    cancel()
    setPlaybackFrom(null)
    setOpen(false)
  }
  function clear() {
    cancel()
    setPlaybackFrom(null)
    setAttachment(null)
    setScene(null)
    setAnalysis(null)
    setMessages([])
    setQueryContext(null)
    setError('')
    setInput('')
    inputRef.current?.focus()
  }
  async function send(text = input) {
    const message = text.trim()
    if (!message || requestRef.current) return
    const { ids, question } = parseSceneMessage(message)
    if (ids.length > 1) {
      setError('Enter one scene ID at a time.')
      return
    }
    if (ids.length === 1) {
      openScene(ids[0], question)
      return
    }
    const history = messages.slice(-6).map(({ role, content }) => ({ role, content: content.slice(0, 3000) }))
    const controller = new AbortController()
    requestRef.current = controller
    setMessages(previous => [...previous, { role: 'user', content: message }])
    setInput('')
    setLoading(true)
    setError('')
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; controller.abort() }, 35000)
    try {
      const response = await sendChatMessageApi({ message, history, queryContext, token, signal: controller.signal })
      if (requestRef.current !== controller) return
      setQueryContext(response.query_context ?? null)
      setMessages(previous => [...previous, { role: 'assistant', content: response.reply, response }])
    } catch {
      if (requestRef.current !== controller) return
      setError(timedOut ? 'The assistant took too long to respond. Please try again.' : 'The assistant could not be reached. Please try again.')
    } finally {
      clearTimeout(timer)
      if (requestRef.current === controller) {
        requestRef.current = null
        setLoading(false)
      }
    }
  }

  function detachScene() {
    cancel()
    setAttachment(null)
    setScene(null)
    setAnalysis(null)
    setInput('')
    setError('')
  }

  const canKeepScene = Boolean(user?.role === 'engineer' && token && draftReady && scene?.video_id)
  const sceneKept = canKeepScene && isSelected(scene.scene_id)

  function keepScene() {
    if (!canKeepScene || sceneKept) return
    try {
      addItem({
        id: scene.scene_id,
        videoId: scene.video_id,
        startSeconds: scene.start_s,
        endSeconds: scene.end_s,
        timestamp: formatTimestamp(scene.start_s, scene.end_s),
        description: scene.caption,
        thumbnail: scene.thumbnail_url,
        previewUrl: scene.playback_url,
        weather: scene.weather,
        timeOfDay: scene.time_of_day,
        objects: scene.objects
      }, attachment.searchMeta || {})
      setError('')
    } catch (failure) {
      setError(failure.message)
    }
  }

  const draftAction = canKeepScene && (sceneKept ? <>
    <span role="status" className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800"><Check size={14} aria-hidden="true" /> In Dataset Draft</span>
    <Link to="/datasets/draft" onClick={close} className="text-xs font-semibold underline">Open Dataset Draft</Link>
  </> : <button type="button" onClick={keepScene} className="inline-flex min-h-8 items-center gap-1.5 border border-stone-400 px-2 py-1 text-xs font-semibold hover:border-orange-500 hover:bg-orange-50">
    <Plus size={14} aria-hidden="true" /> Keep in Draft
  </button>)

  async function analyzeScene() {
    const checkQuery = sceneMode === 'query'
    const analysisMode = sceneMode === 'motion' || (checkQuery && scene?.playback_url) ? 'motion' : 'quick'
    if (!attachment || !scene || !token || requestRef.current || (analysisMode === 'motion' && !scene.playback_url)) return
    const question = input.trim()
    if (checkQuery && !question) return
    const controller = new AbortController()
    requestRef.current = controller
    setLoading(true)
    setAnalysis(null)
    setError('')
    const timer = setTimeout(() => controller.abort(), analysisMode === 'motion' ? 50000 : 35000)
    try {
      const result = await reviewSceneApi({
        sceneId: attachment.id, analyzeImages: true, analysisMode, checkQuery, question, token,
        ...(scene.gemini_fallback_enabled ? { allowGeminiFallback: true } : {}),
        signal: controller.signal
      })
      if (requestRef.current !== controller) return
      setScene(result)
      setAnalysis({ ...result, question })
      if (result.status === 'analyzed') setInput(current => current === input ? '' : current)
    } catch (failure) {
      if (requestRef.current === controller) setError(controller.signal.aborted ? 'Scene analysis timed out.' : failure.message)
    } finally {
      clearTimeout(timer)
      if (requestRef.current === controller) {
        requestRef.current = null
        setLoading(false)
      }
    }
  }

  const sceneModeHint = {
    quick: 'Examples: traffic lights, vehicles, signs. Sends up to 3 anonymized images.',
    motion: 'Examples: direction, stopping, changes over time. Sends up to 12 anonymized images.',
    query: `Checks each condition in your query. Sends up to ${scene?.playback_url ? 12 : 3} anonymized images.`
  }[sceneMode]

  return <div className="fixed bottom-5 right-5 z-50 text-stone-950">
    {!open && <button type="button" onClick={() => setOpen(true)} className="scene-button scene-button-accent px-4 py-3" aria-label="Open SceneSearch assistant">
      <MessageCircle size={20} /> SceneSearch Assistant
    </button>}
    {open && <section role="dialog" aria-label="SceneSearch Assistant" onKeyDown={event => {
      if (event.key !== 'Escape') return
      if (showPlayback) setPlaybackFrom(null)
      else close()
    }} className={`flex h-[min(640px,85dvh)] flex-col border-2 border-black bg-stone-50 shadow-[5px_5px_0_#000] ${showPlayback ? 'w-[min(680px,calc(100vw-40px))]' : 'w-[min(440px,calc(100vw-40px))]'}`}>
      <header className="flex items-center justify-between border-b-2 border-black bg-orange-400 p-3">
        <div><h2 className="font-bold">SceneSearch Assistant</h2><p className="text-xs">Help and search suggestions</p></div>
        <div className="flex gap-1">
          <button type="button" aria-label="Clear conversation" onClick={clear} className="p-2 hover:bg-orange-300"><Trash2 size={18} /></button>
          <button type="button" aria-label="Close assistant" onClick={close} className="p-2 hover:bg-orange-300"><X size={20} /></button>
        </div>
      </header>
      {showPlayback && scene?.playback_url ? <ScenePlayback scene={scene} from={playbackFrom} onBack={() => setPlaybackFrom(null)} /> : <>
      <div className="min-h-0 flex-1 overflow-y-auto p-4" role="log" aria-live="polite" aria-busy={loading}>
        {attachment ? <SceneReview scene={scene} analysis={analysis} loading={sceneLoading} onDetach={detachScene} onOpenPlayback={setPlaybackFrom} hasSession={Boolean(token)} draftAction={draftAction} /> : <>
        <p className="mb-3 text-sm">I can help you use SceneSearch, write search queries, and understand system status. Suggestions are sent to Search only when you choose to use them.</p>
        {messages.length === 0 && <div role="group" aria-label="Suggested questions" className="mb-4 grid gap-2">
          <h3 className="text-sm font-bold">Suggested questions</h3>
          {initialQuestions(user?.role).map(prompt => <button key={prompt} type="button" onClick={() => send(prompt)} className="min-h-11 border border-stone-300 bg-white p-2 text-left text-sm hover:border-orange-500 focus-visible:outline-2 focus-visible:outline-orange-500">{prompt}</button>)}
          <p className="text-xs text-stone-500">Choose a question to ask the assistant.</p>
        </div>}
        {messages.map((message, index) => <article key={index} className={`mb-4 border p-3 text-sm ${message.role === 'user' ? 'ml-8 border-orange-300 bg-orange-50' : 'mr-3 border-stone-300 bg-white'}`}>
          <p className="mb-1 text-xs font-bold">{message.role === 'user' ? 'You' : 'Assistant'}</p>
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
          {message.response?.suggested_queries?.map((query, queryIndex) => <div key={queryIndex} className="mt-3 border-l-2 border-orange-500 pl-2">
            <p className="text-xs font-bold">Suggested query ({query.language === 'vi' ? 'Vietnamese' : 'English'})</p>
            <p className="my-1 whitespace-pre-wrap">{query.text}</p>
            {user ? <Link to={`/search?q=${encodeURIComponent(query.text)}`} onClick={close} className="inline-block border border-black px-2 py-1 text-xs font-bold hover:bg-orange-100">Use this query</Link> : <Link to="/auth" onClick={close} className="text-xs underline">Sign in to search</Link>}
          </div>)}
          <StatusCard status={message.response?.runtime_status} />
          {message.response?.actions?.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{message.response.actions.filter(action => ROUTES.has(action.href)).map(action => <Link key={action.href} to={action.href} onClick={async event => {
            if (action.href === '/auth' && user) {
              // A cached login may have expired on the server.
              event.preventDefault()
              await logout()
              navigate('/auth')
            }
            close()
          }} className="border border-stone-400 px-2 py-1 text-xs hover:bg-orange-100">{ACTION_LABELS[action.href] || action.label}</Link>)}</div>}
          {message.response?.references?.length > 0 && <p className="mt-3 text-xs text-stone-500">Related help: {message.response.references.map(reference => reference.title).join(' · ')}</p>}
          {message.response?.notice && <p className="mt-2 text-xs text-amber-800">{message.response.notice}</p>}
        </article>)}
        {followups?.questions.length > 0 && <div role="group" aria-label={followupTitle} className="mb-4 grid gap-2">
          <h3 className="text-sm font-bold">{followupTitle}</h3>
          {followups.questions.map(question => <button key={question} type="button" onClick={() => send(question)} className="min-h-11 border border-stone-300 bg-white p-2 text-left text-sm hover:border-orange-500 focus-visible:outline-2 focus-visible:outline-orange-500">{question}</button>)}
        </div>}
        {followups?.kind === 'exhausted' && <p className="mb-4 text-sm text-stone-600">You can enter another question or describe a scene you want to find.</p>}
        </>}
        {loading && <p role="status" className="text-sm text-stone-600">Preparing a response…</p>}
        {error && <p role="alert" className="border border-red-300 p-2 text-sm text-red-800">{error}</p>}
        <div ref={endRef} />
      </div>
      <form onSubmit={event => { event.preventDefault(); if (canSubmitMessage) send(); else analyzeScene() }} className="space-y-2 border-t border-stone-300 p-3">
        <label className="sr-only" htmlFor="assistant-message">Message for the assistant</label>
        <div className="flex items-end gap-2">
          <textarea id="assistant-message" ref={inputRef} value={input} onChange={event => setInput(event.target.value)} maxLength={2000} rows={2} placeholder={attachment ? 'Ask about the attached scene (optional)…' : 'Ask for help, describe a scene, or paste a scene ID…'} onKeyDown={event => {
            if (canSubmitMessage && event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() }
          }} className="min-w-0 flex-1 resize-none border border-stone-400 bg-white p-2 text-sm" />
          {canSubmitMessage && <button type="submit" disabled={loading || !input.trim()} aria-label={attachment ? 'Attach scene' : 'Send message'} className="border border-black bg-orange-400 p-3 disabled:opacity-40"><Send size={18} /></button>}
        </div>
        {attachment && !canSubmitMessage && <>
          <fieldset className="grid grid-cols-3 border border-stone-400 divide-x divide-stone-400" disabled={loading || sceneLoading || !scene}>
            <legend className="sr-only">Scene analysis mode</legend>
            {sceneModes.map(({ id, label }) => <label key={id} className="min-w-0">
              <input type="radio" name="scene-mode" value={id} checked={sceneMode === id} disabled={id === 'motion' && !scene?.playback_url} onChange={() => setSceneMode(id)} className="peer sr-only" />
              <span className="flex min-h-10 cursor-pointer items-center justify-center bg-white px-1 py-1 text-center text-xs font-semibold hover:bg-orange-50 peer-checked:bg-orange-100 peer-checked:text-orange-950 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-[-2px] peer-focus-visible:outline-orange-600 peer-disabled:cursor-default peer-disabled:opacity-50">{label}</span>
            </label>)}
          </fieldset>
          <p className="text-[11px] text-stone-600">{sceneModeHint}</p>
          {scene?.gemini_fallback_enabled && <p className="text-[11px] text-stone-600">
            Your question and anonymized images go to NVIDIA. Gemini may receive them if NVIDIA is unavailable.
          </p>}
          <button type="submit" disabled={loading || sceneLoading || !scene || (sceneMode === 'query' && !input.trim())} className="flex min-h-10 w-full items-center justify-center gap-2 border-2 border-black bg-orange-400 px-3 py-1 text-sm font-bold hover:bg-orange-300 disabled:opacity-40">
            <Send size={15} aria-hidden="true" /> {scene?.gemini_fallback_enabled ? 'Analyze scene' : 'Send to NVIDIA'}
          </button>
        </>}
        <p className="mt-2 text-[11px] text-stone-500">AI responses may be inaccurate. Do not share passwords or API keys in chat.</p>
      </form>
      </>}
    </section>}
  </div>
}
