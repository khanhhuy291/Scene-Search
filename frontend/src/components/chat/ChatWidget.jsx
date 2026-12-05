import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { MessageCircle, Send, Trash2, X } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { sendChatMessageApi } from '../../api/chat'
import { initialQuestions, followupQuestions } from './suggestedQuestions'

const ROUTES = new Set(['/auth', '/search', '/datasets/draft', '/datasets', '/ingest', '/admin'])

function StatusCard({ status }) {
  if (!status) return null
  return <div className="mt-3 border border-stone-300 p-3 text-xs" aria-label="Trạng thái đọc từ hệ thống">
    <p className="font-bold">Trạng thái đọc từ hệ thống</p>
    <p>Video đã công bố cho tìm kiếm: {status.published_videos ?? 'chưa đọc được'}</p>
    <p>Embedding: {status.embedding_state ?? 'chưa đọc được'}</p>
    {status.pending_tasks !== null && status.pending_tasks !== undefined && <p>Tác vụ chờ hoặc đang xử lý: {status.pending_tasks}</p>}
    <p className="mt-1 text-stone-500">Kiểm tra lúc {new Date(status.checked_at).toLocaleString('vi-VN')}</p>
    {status.unavailable?.length > 0 && <p>Một số trạng thái chưa đọc được. Không suy ra rằng dịch vụ đã dừng.</p>}
  </div>
}

export function ChatWidget() {
  const { token, user, logout } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const requestRef = useRef(null)
  const endRef = useRef(null)
  const inputRef = useRef(null)
  const latest = messages.at(-1)
  const followups = !loading && !error && latest?.role === 'assistant'
    ? followupQuestions(latest.response, user?.role, messages.filter(message => message.role === 'user').map(message => message.content))
    : null
  const followupTitle = followups?.kind === 'other' ? 'Bạn cũng có thể hỏi' : 'Câu hỏi liên quan'

  useEffect(() => () => requestRef.current?.abort(), [])
  // Answers and status belong to the current authenticated session only.
  useEffect(() => {
    requestRef.current?.abort()
    requestRef.current = null
    setMessages([])
    setInput('')
    setLoading(false)
    setError('')
  }, [token])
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
    setOpen(false)
  }
  function clear() {
    cancel()
    setMessages([])
    setError('')
    setInput('')
    inputRef.current?.focus()
  }
  async function send(text = input) {
    const message = text.trim()
    if (!message || requestRef.current) return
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
      const response = await sendChatMessageApi({ message, history, token, signal: controller.signal })
      if (requestRef.current !== controller) return
      setMessages(previous => [...previous, { role: 'assistant', content: response.reply, response }])
    } catch (failure) {
      if (requestRef.current !== controller) return
      setError(timedOut ? 'Trợ lý phản hồi quá lâu. Bạn có thể thử lại.' : failure.message || 'Chưa kết nối được trợ lý.')
    } finally {
      clearTimeout(timer)
      if (requestRef.current === controller) {
        requestRef.current = null
        setLoading(false)
      }
    }
  }

  return <div className="fixed bottom-5 right-5 z-50 text-stone-950">
    {!open && <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-2 border-2 border-black bg-orange-400 px-4 py-3 font-bold shadow-[4px_4px_0_#000]" aria-label="Mở trợ lý SceneSearch">
      <MessageCircle size={20} /> Trợ lý SceneSearch
    </button>}
    {open && <section role="dialog" aria-label="Trợ lý SceneSearch" onKeyDown={event => { if (event.key === 'Escape') close() }} className="flex h-[min(720px,calc(100dvh-40px))] w-[min(440px,calc(100vw-40px))] flex-col border-2 border-black bg-stone-50 shadow-[5px_5px_0_#000]">
      <header className="flex items-center justify-between border-b-2 border-black bg-orange-400 p-3">
        <div><h2 className="font-bold">Trợ lý SceneSearch</h2><p className="text-xs">Hướng dẫn & gợi ý tìm kiếm</p></div>
        <div className="flex gap-1">
          <button type="button" aria-label="Xóa cuộc trò chuyện" onClick={clear} className="p-2 hover:bg-orange-300"><Trash2 size={18} /></button>
          <button type="button" aria-label="Đóng trợ lý" onClick={close} className="p-2 hover:bg-orange-300"><X size={20} /></button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4" role="log" aria-live="polite" aria-busy={loading}>
        <p className="mb-3 text-sm">Tôi giúp bạn dùng SceneSearch, viết câu tìm và hiểu trạng thái hệ thống. Gợi ý chỉ được gửi sang tìm kiếm khi bạn chọn dùng.</p>
        {messages.length === 0 && <div role="group" aria-label="Bạn có thể hỏi" className="mb-4 grid gap-2">
          <h3 className="text-sm font-bold">Bạn có thể hỏi</h3>
          {initialQuestions(user?.role).map(prompt => <button key={prompt} type="button" onClick={() => send(prompt)} className="min-h-11 border border-stone-300 bg-white p-2 text-left text-sm hover:border-orange-500 focus-visible:outline-2 focus-visible:outline-orange-500">{prompt}</button>)}
          <p className="text-xs text-stone-500">Chọn một câu để hỏi trợ lý.</p>
        </div>}
        {messages.map((message, index) => <article key={index} className={`mb-4 border p-3 text-sm ${message.role === 'user' ? 'ml-8 border-orange-300 bg-orange-50' : 'mr-3 border-stone-300 bg-white'}`}>
          <p className="mb-1 text-xs font-bold">{message.role === 'user' ? 'Bạn' : 'Trợ lý'}</p>
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
          {message.response?.suggested_queries?.map((query, queryIndex) => <div key={queryIndex} className="mt-3 border-l-2 border-orange-500 pl-2">
            <p className="text-xs font-bold">Gợi ý {query.language === 'vi' ? 'tiếng Việt' : 'tiếng Anh'}</p>
            <p className="my-1 whitespace-pre-wrap">{query.text}</p>
            {user ? <Link to={`/search?q=${encodeURIComponent(query.text)}`} onClick={close} className="inline-block border border-black px-2 py-1 text-xs font-bold hover:bg-orange-100">Dùng câu này để tìm</Link> : <Link to="/auth" onClick={close} className="text-xs underline">Đăng nhập để tìm kiếm</Link>}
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
          }} className="border border-stone-400 px-2 py-1 text-xs hover:bg-orange-100">{action.label}</Link>)}</div>}
          {message.response?.references?.length > 0 && <p className="mt-3 text-xs text-stone-500">Hướng dẫn tham chiếu: {message.response.references.map(reference => reference.title).join(' · ')}</p>}
          {message.response?.notice && <p className="mt-2 text-xs text-amber-800">{message.response.notice}</p>}
        </article>)}
        {followups?.questions.length > 0 && <div role="group" aria-label={followupTitle} className="mb-4 grid gap-2">
          <h3 className="text-sm font-bold">{followupTitle}</h3>
          {followups.questions.map(question => <button key={question} type="button" onClick={() => send(question)} className="min-h-11 border border-stone-300 bg-white p-2 text-left text-sm hover:border-orange-500 focus-visible:outline-2 focus-visible:outline-orange-500">{question}</button>)}
        </div>}
        {followups?.kind === 'exhausted' && <p className="mb-4 text-sm text-stone-600">Bạn có thể nhập câu hỏi khác hoặc mô tả cảnh muốn tìm.</p>}
        {loading && <p role="status" className="text-sm text-stone-600">Đang chuẩn bị hướng dẫn…</p>}
        {error && <p role="alert" className="border border-red-300 p-2 text-sm text-red-800">{error}</p>}
        <div ref={endRef} />
      </div>
      <form onSubmit={event => { event.preventDefault(); send() }} className="border-t border-stone-300 p-3">
        <label className="sr-only" htmlFor="assistant-message">Câu hỏi cho trợ lý</label>
        <div className="flex items-end gap-2">
          <textarea id="assistant-message" ref={inputRef} value={input} onChange={event => setInput(event.target.value)} maxLength={2000} rows={2} placeholder="Hỏi cách dùng hoặc mô tả scene muốn tìm…" onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() }
          }} className="min-w-0 flex-1 resize-none border border-stone-400 bg-white p-2 text-sm" />
          <button type="submit" disabled={loading || !input.trim()} aria-label="Gửi câu hỏi" className="border border-black bg-orange-400 p-3 disabled:opacity-40"><Send size={18} /></button>
        </div>
        <p className="mt-2 text-[11px] text-stone-500">AI có thể nhầm. Không gửi mật khẩu hoặc API key vào chat.</p>
      </form>
    </section>}
  </div>
  return (
    <>
      {/* Floating Action Button */}
      <AnimatePresence>
        {!isOpen && (
          <motion.button
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => setIsOpen(true)}
            className="fixed bottom-[calc(var(--selection-tray-height)+var(--floating-gap))] right-5 z-40 min-h-[var(--floating-control-size)] flex items-center gap-2 p-3 sm:px-4 sm:py-3 bg-amber-500 hover:bg-amber-400 text-stone-950 font-mono font-black uppercase text-xs tracking-wider border-2 border-stone-950 dark:border-amber-400 shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] dark:shadow-[3px_3px_0px_0px_rgba(251,191,36,1)] transition-all cursor-pointer rounded-full sm:rounded-none"
            aria-label="Open AI Chat Assistant"
          >
            <div className="relative flex items-center justify-center">
              <Bot className="w-5 h-5" />
              <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-emerald-500 rounded-full border border-stone-950 animate-pulse" />
            </div>
            <span className="hidden sm:inline">[🤖 AI CHAT ASSISTANT]</span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* Chat Window Drawer / Modal */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 40, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 40, scale: 0.96 }}
            transition={{ duration: 0.2 }}
            className="fixed bottom-2 right-2 left-2 sm:left-auto sm:bottom-6 sm:right-6 z-50 w-auto sm:w-[520px] max-w-full sm:max-w-[calc(100vw-2rem)] h-[85vh] sm:h-[720px] max-h-[calc(100vh-2rem)] flex flex-col bg-[#FAF7F2] dark:bg-[#181512] border-3 border-stone-950 dark:border-[#423b32] shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] dark:shadow-[8px_8px_0px_0px_rgba(251,191,36,0.3)] font-sans overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 bg-stone-900 text-white border-b-2 border-stone-950 dark:border-[#423b32]">
              <div className="flex items-center gap-2.5">
                <div className="p-1.5 bg-amber-500 text-stone-950 border border-stone-950 font-mono">
                  <Bot className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-mono font-black text-xs uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                    SCENESEARCH QA AGENT
                    <span className="text-[9px] bg-amber-400/20 text-amber-300 px-1.5 py-0.5 border border-amber-400/40">
                      NEMOTRON VLM
                    </span>
                  </h3>
                  <p className="text-[10px] text-stone-400 font-mono">
                    Autonomous Iterative Retrieval & Visual Inspection
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1">
                <button
                  onClick={clearChat}
                  title="Clear conversation"
                  className="p-1.5 text-stone-400 hover:text-white hover:bg-stone-800 transition-colors border border-transparent hover:border-stone-700"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setIsOpen(false)}
                  title="Close chat"
                  className="p-1.5 text-stone-400 hover:text-white hover:bg-stone-800 transition-colors border border-transparent hover:border-stone-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Message Area */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4 font-mono text-xs">
              {messages.map((msg, idx) => {
                const isAssistant = msg.role === 'assistant'
                const hasReasoning = Boolean(msg.reasoning)
                const isReasoningOpen = expandedReasoning[idx]
                const sources = msg.sources || []
                const queriesTried = msg.queriesTried || []

                return (
                  <div
                    key={idx}
                    className={`flex flex-col ${isAssistant ? 'items-start' : 'items-end'} space-y-1`}
                  >
                    <span className="text-[10px] uppercase font-bold text-stone-500 dark:text-stone-400">
                      {isAssistant ? '🤖 Nemotron Agent' : '👤 You'}
                    </span>

                    <div
                      className={`max-w-[94%] p-3.5 border-2 ${
                        isAssistant
                          ? 'bg-white dark:bg-[#201c18] text-stone-900 dark:text-stone-100 border-stone-950 dark:border-[#423b32] shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] dark:shadow-[3px_3px_0px_0px_rgba(0,0,0,0.5)]'
                          : 'bg-amber-100 dark:bg-amber-950/40 text-stone-950 dark:text-amber-200 border-stone-950 dark:border-amber-700 shadow-[3px_3px_0px_0px_rgba(0,0,0,1)]'
                      }`}
                    >
                      {/* Search Formulation & Paraphrase Badges */}
                      {msg.queryUsed && (
                        <div className="mb-2.5 pb-2 border-b border-dashed border-stone-300 dark:border-stone-700 space-y-1">
                          <div className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-400 font-bold">
                            <Search className="w-3.5 h-3.5 flex-shrink-0" />
                            <span>Truy vấn khớp: &quot;{msg.queryUsed}&quot;</span>
                          </div>
                          {queriesTried.length > 1 && (
                            <div className="text-[9px] text-stone-500 dark:text-stone-400 font-mono">
                              🔄 Agent đã thử {queriesTried.length} phiên bản: {queriesTried.map(q => `"${q}"`).join(' ➔ ')}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Reasoning Trace Accordion (Chain of Thought Toggle) */}
                      {hasReasoning && (
                        <div className="mb-3 border-2 border-amber-400/80 dark:border-amber-600/80 bg-amber-50/70 dark:bg-stone-900/90 shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">
                          <button
                            type="button"
                            onClick={() => toggleReasoning(idx)}
                            className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-mono font-black uppercase tracking-wider text-amber-950 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-stone-800 transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <Sparkles className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 animate-pulse" />
                              <span>{isReasoningOpen ? '▼ ẨN CHAIN OF THOUGHT (SUY LUẬN AI)' : '▶ BẤM XEM CHAIN OF THOUGHT (SUY LUẬN AI)'}</span>
                            </span>
                            <span className="text-[9px] px-1.5 py-0.5 bg-amber-200 dark:bg-amber-950 border border-stone-950 dark:border-amber-400 font-bold">
                              {isReasoningOpen ? 'THU GỌN ▲' : 'XEM ▼'}
                            </span>
                          </button>
                          {isReasoningOpen && (
                            <div className="p-3 text-[11px] text-stone-800 dark:text-stone-300 font-mono whitespace-pre-wrap border-t-2 border-amber-300 dark:border-stone-800 max-h-52 overflow-y-auto leading-relaxed bg-white/90 dark:bg-black/40">
                              {msg.reasoning}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Main Message Text */}
                      <div className="whitespace-pre-wrap font-sans text-xs leading-relaxed">
                        {msg.content}
                      </div>

                      {/* Cited Visual Scene Cards (Clickable for Video Playback) */}
                      {sources.length > 0 && (
                        <div className="mt-3.5 pt-3 border-t border-stone-200 dark:border-stone-800 space-y-2">
                          <div className="flex items-center justify-between text-[10px] font-bold uppercase text-stone-500 dark:text-stone-400">
                            <span className="flex items-center gap-1">
                              <Layers className="w-3 h-3" />
                              Phân cảnh trích dẫn ({sources.length}):
                            </span>
                            <span className="text-[9px] text-amber-600 dark:text-amber-400">
                              (Bấm vào thẻ để xem video ▶)
                            </span>
                          </div>

                          <div className="grid grid-cols-1 gap-2">
                            {sources.map((src, sIdx) => (
                              <div
                                key={sIdx}
                                onClick={() => setSelectedVideoScene(src)}
                                className="group relative flex gap-2.5 p-2 bg-stone-100 dark:bg-stone-900 border-2 border-stone-300 dark:border-stone-700 hover:border-amber-500 dark:hover:border-amber-400 cursor-pointer transition-all shadow-[2px_2px_0px_0px_rgba(0,0,0,0.1)] hover:shadow-[3px_3px_0px_0px_rgba(251,191,36,0.6)]"
                              >
                                <div className="relative w-24 h-16 bg-stone-950 border border-stone-400 dark:border-stone-700 flex-shrink-0 overflow-hidden flex items-center justify-center">
                                  {src.preview_url ? (
                                    <img
                                      src={attachToken(src.preview_url)}
                                      alt={`Scene ${sIdx + 1}`}
                                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                      onError={(e) => {
                                        e.target.style.display = 'none'
                                      }}
                                    />
                                  ) : (
                                    <ImageIcon className="w-5 h-5 text-stone-600" />
                                  )}
                                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                    <div className="p-1 bg-amber-500 text-stone-950 rounded-full">
                                      <Play className="w-3 h-3 fill-current" />
                                    </div>
                                  </div>
                                </div>

                                <div className="flex-1 min-w-0 font-mono">
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="text-[10px] font-black text-amber-600 dark:text-amber-400 group-hover:underline flex items-center gap-1">
                                      [Scene {sIdx + 1}]
                                      <Play className="w-2.5 h-2.5 fill-current" />
                                    </span>
                                    <span className="text-[9px] px-1 py-0.5 bg-stone-200 dark:bg-stone-800 text-stone-700 dark:text-stone-300 flex items-center gap-0.5 border border-stone-300 dark:border-stone-700">
                                      <Clock className="w-2.5 h-2.5 text-amber-500" />
                                      {src.timestamp || `${src.timestamp_s?.toFixed(1)}s`}
                                    </span>
                                  </div>
                                  <div className="text-[9px] text-stone-500 dark:text-stone-400 truncate mt-0.5">
                                    VID: {src.video_id}
                                  </div>
                                  <p className="text-[10px] font-sans text-stone-700 dark:text-stone-300 line-clamp-2 mt-0.5 leading-tight">
                                    {src.caption || 'No caption provided.'}
                                  </p>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}

              {/* Live Chain-of-Thought (CoT) Progress Indicator */}
              {loading && (
                <div className="flex flex-col items-start space-y-1.5 w-full">
                  <div className="flex items-center gap-1.5 text-[10px] uppercase font-bold text-amber-600 dark:text-amber-400">
                    <Sparkles className="w-3 h-3 text-amber-500 animate-spin" />
                    <span>🧠 AI AGENT CHAIN-OF-THOUGHT (LIVE TRACE)</span>
                  </div>
                  <div className="w-full p-3.5 bg-white dark:bg-[#201c18] border-2 border-stone-950 dark:border-amber-400/60 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] dark:shadow-[4px_4px_0px_0px_rgba(251,191,36,0.3)] space-y-2">
                    <div className="flex items-center justify-between pb-1.5 border-b border-stone-200 dark:border-stone-700 text-[10px] font-mono">
                      <span className="font-bold text-amber-600 dark:text-amber-400 flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping inline-block" />
                        {COT_STAGES[cotStep].title}
                      </span>
                      <span className="text-stone-400 font-bold">{cotStep + 1}/4</span>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <div className="text-xl flex-shrink-0 animate-bounce">
                        {COT_STAGES[cotStep].icon}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs text-stone-900 dark:text-stone-100 font-sans font-medium">
                          {COT_STAGES[cotStep].desc}
                        </p>
                      </div>
                    </div>

                    {/* Step progress dots */}
                    <div className="grid grid-cols-4 gap-1.5 pt-1">
                      {COT_STAGES.map((s, sIdx) => (
                        <div
                          key={sIdx}
                          className={`h-1.5 rounded-sm transition-all duration-300 ${
                            sIdx <= cotStep
                              ? 'bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.6)]'
                              : 'bg-stone-200 dark:bg-stone-800'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Quick Prompts */}
            {messages.length <= 2 && !loading && (
              <div className="px-4 py-2 bg-stone-100/80 dark:bg-stone-900/60 border-t border-stone-200 dark:border-stone-800">
                <div className="text-[9px] font-mono font-bold uppercase text-stone-500 dark:text-stone-400 mb-1.5 flex items-center gap-1">
                  <Sparkles className="w-2.5 h-2.5 text-amber-500" />
                  Gợi ý câu hỏi nhanh:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS.map((prompt, pIdx) => (
                    <button
                      key={pIdx}
                      onClick={() => handleSend(prompt)}
                      className="text-[10px] font-mono px-2 py-1 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 border border-stone-300 dark:border-stone-700 hover:border-amber-500 dark:hover:border-amber-400 hover:text-amber-600 transition-colors text-left"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Input Form */}
            <div className="p-3 bg-stone-50 dark:bg-[#1f1b16] border-t-2 border-stone-950 dark:border-[#423b32]">
              <div className="flex items-center justify-between mb-2 text-[10px] font-mono text-stone-500 dark:text-stone-400">
                <span>Shift+Enter xuống dòng, Enter để gửi</span>
                <div className="flex items-center gap-1">
                  <span>Số ảnh đọc:</span>
                  <select
                    value={limit}
                    onChange={(e) => setLimit(e.target.value)}
                    className="bg-white dark:bg-stone-800 text-stone-900 dark:text-white border border-stone-300 dark:border-stone-700 px-1 py-0.5 text-[10px] font-bold"
                  >
                    <option value={3}>3 cảnh</option>
                    <option value={5}>5 cảnh (khuyên dùng)</option>
                    <option value={8}>8 cảnh</option>
                    <option value={10}>10 cảnh (tối đa)</option>
                  </select>
                </div>
              </div>

              <div className="flex gap-2">
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Nhập câu hỏi hoặc yêu cầu tìm kiếm phân cảnh..."
                  rows={2}
                  disabled={loading}
                  className="flex-1 p-2.5 bg-white dark:bg-[#141210] text-stone-950 dark:text-stone-100 text-xs font-sans border-2 border-stone-950 dark:border-stone-700 focus:border-amber-500 focus:outline-none resize-none"
                />
                <button
                  onClick={() => handleSend()}
                  disabled={loading || !input.trim()}
                  className="px-4 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-stone-950 font-mono font-bold text-xs border-2 border-stone-950 dark:border-amber-400 shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] flex items-center justify-center cursor-pointer transition-all"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Video Clip Modal Inspector */}
      <AnimatePresence>
        {selectedVideoScene && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
            <div
              className="relative w-full max-w-3xl bg-[#FAF7F2] dark:bg-[#181512] border-3 border-stone-950 dark:border-[#423b32] shadow-[10px_10px_0px_0px_rgba(0,0,0,1)] dark:shadow-[10px_10px_0px_0px_rgba(251,191,36,0.3)] overflow-hidden flex flex-col max-h-[90vh]"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between px-4 py-3 bg-stone-900 text-white border-b-2 border-stone-950 font-mono">
                <div className="flex items-center gap-2">
                  <Film className="w-4 h-4 text-amber-400" />
                  <span className="font-bold text-xs uppercase tracking-wider text-amber-300">
                    XEM VIDEO PHÂN CẢNH ({selectedVideoScene.timestamp})
                  </span>
                </div>
                <button
                  onClick={() => setSelectedVideoScene(null)}
                  className="p-1 hover:bg-stone-800 text-stone-400 hover:text-white transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Video Player */}
              <div className="relative w-full bg-black aspect-video flex items-center justify-center overflow-hidden">
                {selectedVideoScene.clip_url ? (
                  <video
                    key={selectedVideoScene.point_id || selectedVideoScene.video_id}
                    ref={videoRef}
                    src={attachToken(selectedVideoScene.clip_url)}
                    poster={attachToken(selectedVideoScene.preview_url) || undefined}
                    controls
                    autoPlay
                    preload="auto"
                    playsInline
                    onLoadedMetadata={(e) => {
                      playSegment(e.currentTarget, selectedVideoScene.timestamp_s, selectedVideoScene.ts_end_s)
                    }}
                    onTimeUpdate={(e) => enforceSegmentEnd(e.currentTarget, selectedVideoScene.timestamp_s, selectedVideoScene.ts_end_s)}
                    onSeeked={(e) => enforceSegmentEnd(e.currentTarget, selectedVideoScene.timestamp_s, selectedVideoScene.ts_end_s)}
                    onPlay={(e) => restartSegmentOnPlay(e.currentTarget, selectedVideoScene.timestamp_s, selectedVideoScene.ts_end_s)}
                    className="w-full h-full object-contain bg-black"
                  >
                    Trình duyệt không hỗ trợ thẻ video.
                  </video>
                ) : selectedVideoScene.preview_url ? (
                  <img
                    src={attachToken(selectedVideoScene.preview_url)}
                    alt="Preview"
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="text-stone-400 font-mono text-xs flex flex-col items-center gap-2">
                    <ImageIcon className="w-8 h-8 text-stone-600" />
                    <span>Không có video clip cho phân cảnh này</span>
                  </div>
                )}
              </div>

              {/* Scene Metadata Details */}
              <div className="p-4 space-y-2.5 font-mono text-xs bg-stone-50 dark:bg-[#1a1714] border-t-2 border-stone-950 dark:border-stone-800 overflow-y-auto">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 bg-amber-400 text-stone-950 font-bold border border-stone-950 text-[10px]">
                    VID: {selectedVideoScene.video_id}
                  </span>
                  <span className="px-2 py-0.5 bg-stone-200 dark:bg-stone-800 text-stone-800 dark:text-stone-200 border border-stone-400 dark:border-stone-700 text-[10px] flex items-center gap-1">
                    <Clock className="w-3 h-3 text-amber-500" />
                    Khung thời gian: {selectedVideoScene.timestamp} ({selectedVideoScene.timestamp_s?.toFixed(1)}s)
                  </span>
                  {selectedVideoScene.score != null && (
                    <span className="px-2 py-0.5 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-500 text-[10px]">
                      Độ khớp: {(selectedVideoScene.score * 100).toFixed(1)}%
                    </span>
                  )}
                </div>

                <div className="p-3 bg-white dark:bg-[#221e1a] border border-stone-300 dark:border-stone-700">
                  <div className="text-[10px] uppercase font-bold text-stone-500 dark:text-stone-400 mb-1">
                    Caption mô tả:
                  </div>
                  <p className="font-sans text-xs text-stone-900 dark:text-stone-100 leading-relaxed">
                    {selectedVideoScene.caption || 'Chưa có caption cho phân cảnh này.'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}
      </AnimatePresence>
    </>
  )
}
