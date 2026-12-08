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
  const [queryContext, setQueryContext] = useState(null)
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
    setQueryContext(null)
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
    setQueryContext(null)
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
      const response = await sendChatMessageApi({ message, history, queryContext, token, signal: controller.signal })
      if (requestRef.current !== controller) return
      setQueryContext(response.query_context ?? null)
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
    {open && <section role="dialog" aria-label="Trợ lý SceneSearch" onKeyDown={event => { if (event.key === 'Escape') close() }} className="flex h-[min(640px,85dvh)] w-[min(440px,calc(100vw-40px))] flex-col border-2 border-black bg-stone-50 shadow-[5px_5px_0_#000]">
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
}
