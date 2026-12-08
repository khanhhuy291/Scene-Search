import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import { ChatWidget } from '../components/chat/ChatWidget'
import { useAuth } from '../context/AuthContext'
import { sendChatMessageApi } from '../api/chat'
import { followupQuestions } from '../components/chat/suggestedQuestions'

vi.mock('../context/AuthContext', () => ({ useAuth: vi.fn() }))
vi.mock('../api/chat', () => ({ sendChatMessageApi: vi.fn() }))

function Location() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname}{location.search}</output>
}
function setup() {
  const view = render(<MemoryRouter><ChatWidget /><Location /></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: 'Mở trợ lý SceneSearch' }))
  return view
}
function send(text) {
  fireEvent.change(screen.getByLabelText('Câu hỏi cho trợ lý'), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Gửi câu hỏi' }))
}
beforeEach(() => {
  vi.resetAllMocks()
  useAuth.mockReturnValue({ user: { role: 'engineer' }, token: 'test-session', logout: vi.fn() })
  sendChatMessageApi.mockResolvedValue({ reply: 'Hướng dẫn từ hệ thống', suggested_queries: [], actions: [] })
})

it('sends the current session and prior messages without duplicating the new message', async () => {
  setup()
  send('Cách tìm xe?')
  await screen.findByText('Hướng dẫn từ hệ thống')
  expect(sendChatMessageApi).toHaveBeenCalledWith(expect.objectContaining({ token: 'test-session', message: 'Cách tìm xe?', history: [] }))
  send('Còn cách lưu?')
  await waitFor(() => expect(sendChatMessageApi).toHaveBeenCalledTimes(2))
  expect(sendChatMessageApi.mock.calls[1][0].history).toEqual([{ role: 'user', content: 'Cách tìm xe?' }, { role: 'assistant', content: 'Hướng dẫn từ hệ thống' }])
})

it('carries the latest accepted query over successive edits, independently of reply text', async () => {
  const initial = { text: 'Ô tô đỏ qua ngã tư.', language: 'vi' }
  const revised = { text: 'Ô tô đỏ qua ngã tư ban đêm.', language: 'vi' }
  sendChatMessageApi
    .mockResolvedValueOnce({ reply: 'Query ban đầu', suggested_queries: [initial], query_context: initial })
    .mockResolvedValueOnce({ reply: 'Đã sửa thời điểm', suggested_queries: [revised], query_context: revised })
    .mockResolvedValueOnce({ reply: 'Đã sửa màu', query_context: null })
  setup()
  send('Viết query tìm ô tô đỏ qua ngã tư.')
  await screen.findByText('Query ban đầu')
  expect(sendChatMessageApi.mock.calls[0][0].queryContext).toBeNull()
  send('Thêm ban đêm.')
  await screen.findByText('Đã sửa thời điểm')
  expect(sendChatMessageApi.mock.calls[1][0].queryContext).toEqual(initial)
  send('Đổi thành màu trắng.')
  await screen.findByText('Đã sửa màu')
  expect(sendChatMessageApi.mock.calls[2][0].queryContext).toEqual(revised)
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
})

it('clears query state together with conversation history', async () => {
  const query = { text: 'Ô tô đỏ qua ngã tư.', language: 'vi' }
  sendChatMessageApi.mockResolvedValueOnce({ reply: 'Bản nháp', query_context: query })
  setup()
  send('Viết query xe đỏ')
  await screen.findByText('Bản nháp')
  fireEvent.click(screen.getByRole('button', { name: 'Xóa cuộc trò chuyện' }))
  send('Thêm ban đêm.')
  await waitFor(() => expect(sendChatMessageApi).toHaveBeenCalledTimes(2))
  expect(sendChatMessageApi.mock.calls[1][0]).toEqual(expect.objectContaining({ history: [], queryContext: null }))
})

it('does not reuse scene state after the backend switches topics', async () => {
  const query = { text: 'Ô tô đỏ qua ngã tư.', language: 'vi' }
  sendChatMessageApi
    .mockResolvedValueOnce({ reply: 'Bản nháp', query_context: query })
    .mockResolvedValueOnce({ reply: 'Hướng dẫn tài khoản', query_context: null })
  setup()
  send('Viết query xe đỏ')
  await screen.findByText('Bản nháp')
  send('Đổi mật khẩu thế nào?')
  await screen.findByText('Hướng dẫn tài khoản')
  send('Thêm ban đêm.')
  await waitFor(() => expect(sendChatMessageApi).toHaveBeenCalledTimes(3))
  expect(sendChatMessageApi.mock.calls[2][0].queryContext).toBeNull()
})

it('does not carry query state across authenticated sessions', async () => {
  const query = { text: 'Ô tô đỏ qua ngã tư.', language: 'vi' }
  sendChatMessageApi.mockResolvedValueOnce({ reply: 'Bản nháp', query_context: query })
  const view = setup()
  send('Viết query xe đỏ')
  await screen.findByText('Bản nháp')
  useAuth.mockReturnValue({ user: { role: 'admin' }, token: 'another-session', logout: vi.fn() })
  view.rerender(<MemoryRouter><ChatWidget /><Location /></MemoryRouter>)
  await waitFor(() => expect(screen.queryByText('Bản nháp')).not.toBeInTheDocument())
  send('Thêm ban đêm.')
  await waitFor(() => expect(sendChatMessageApi).toHaveBeenCalledTimes(2))
  expect(sendChatMessageApi.mock.calls[1][0]).toEqual(expect.objectContaining({ token: 'another-session', history: [], queryContext: null }))
})

it.each(['clarify.query_edit', 'clarify.query_context'])('offers relevant help after %s without losing free-text input', async card => {
  sendChatMessageApi.mockResolvedValueOnce({ reply: 'Hãy làm rõ điều kiện cần sửa', answer_ids: [card], reply_source: 'clarification', references: [{ id: 'query' }], query_context: null })
  setup()
  send('Thêm điều kiện khác')
  await screen.findByText('Hãy làm rõ điều kiện cần sửa')
  const related = within(screen.getByRole('group', { name: 'Câu hỏi liên quan' }))
  expect(related.getByRole('button', { name: 'Giúp tôi viết query tìm xe đỏ qua ngã tư.' })).toBeInTheDocument()
  expect(screen.getByLabelText('Câu hỏi cho trợ lý')).toBeEnabled()
})

it('only navigates to search when the user selects a suggested query', async () => {
  sendChatMessageApi.mockResolvedValue({ reply: 'Gợi ý cho bạn', suggested_queries: [{ text: 'A red car & a bus', language: 'en' }] })
  setup()
  send('Viết query xe đỏ')
  const link = await screen.findByRole('link', { name: 'Dùng câu này để tìm' })
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
  expect(link.getAttribute('href')).toBe('/search?q=A%20red%20car%20%26%20a%20bus')
  fireEvent.click(link)
  expect(screen.getByTestId('location')).toHaveTextContent('/search?q=A%20red%20car%20%26%20a%20bus')
})

it('cancels and ignores a late response after clearing the conversation', async () => {
  let finish
  sendChatMessageApi.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  setup()
  send('Cách tìm?')
  const signal = sendChatMessageApi.mock.calls[0][0].signal
  fireEvent.click(screen.getByRole('button', { name: 'Xóa cuộc trò chuyện' }))
  expect(signal.aborted).toBe(true)
  finish({ reply: 'Late reply' })
  await waitFor(() => expect(screen.queryByText('Late reply')).not.toBeInTheDocument())
  expect(screen.getByText('Tôi nên viết câu tìm kiếm thế nào?')).toBeInTheDocument()
})

it('does not label unavailable status as zero or follow unknown actions', async () => {
  sendChatMessageApi.mockResolvedValue({ reply: 'Chưa đọc được', runtime_status: { published_videos: null, embedding_state: null, checked_at: '2026-12-02T00:00:00Z', unavailable: ['database'] }, actions: [{ label: 'Unsafe', href: 'https://example.com' }], notice: 'Đang dùng hướng dẫn có sẵn' })
  setup()
  send('Trạng thái?')
  await screen.findByText('Chưa đọc được')
  expect(screen.getByText('Video đã công bố cho tìm kiếm: chưa đọc được')).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Unsafe' })).not.toBeInTheDocument()
  expect(screen.getByText('Đang dùng hướng dẫn có sẵn')).toBeInTheDocument()
})

it('keeps guests on the login route for suggested searches', async () => {
  useAuth.mockReturnValue({ user: null, token: null, logout: vi.fn() })
  sendChatMessageApi.mockResolvedValue({ reply: 'Gợi ý', suggested_queries: [{ text: 'Xe đỏ', language: 'vi' }] })
  setup()
  send('Tìm xe đỏ')
  const link = await screen.findByRole('link', { name: 'Đăng nhập để tìm kiếm' })
  expect(link.getAttribute('href')).toBe('/auth')
  expect(screen.queryByRole('link', { name: 'Dùng câu này để tìm' })).not.toBeInTheDocument()
})

it('shows a request error without inventing an assistant answer', async () => {
  sendChatMessageApi.mockRejectedValue(new Error('Dịch vụ tạm dừng'))
  setup()
  send('Cách tìm?')
  expect(await screen.findByRole('alert')).toHaveTextContent('Dịch vụ tạm dừng')
  expect(screen.queryByText('Hướng dẫn từ hệ thống')).not.toBeInTheDocument()
})

it.each([
  ['engineer', 'Làm sao lưu scene thành dataset?'],
  ['admin', 'Admin nạp video mới như thế nào?'],
  [null, 'Tôi đăng ký tài khoản như thế nào?']
])('shows four starter questions appropriate for %s without calling the API', (role, expected) => {
  useAuth.mockReturnValue({ user: role ? { role } : null, token: role ? 'session' : null, logout: vi.fn() })
  setup()
  const suggestions = within(screen.getByRole('group', { name: 'Bạn có thể hỏi' }))
  expect(suggestions.getAllByRole('button')).toHaveLength(4)
  expect(suggestions.getByRole('button', { name: expected })).toBeInTheDocument()
  if (role !== 'admin') expect(suggestions.queryByRole('button', { name: 'Admin nạp video mới như thế nào?' })).not.toBeInTheDocument()
  if (role !== 'engineer') expect(suggestions.queryByRole('button', { name: 'Làm sao lưu scene thành dataset?' })).not.toBeInTheDocument()
  expect(sendChatMessageApi).not.toHaveBeenCalled()
})

it('clicking a starter sends exactly that question to chat without navigating to search', async () => {
  setup()
  fireEvent.click(screen.getByRole('button', { name: 'SceneSearch giúp tôi làm gì?' }))
  await screen.findByText('Hướng dẫn từ hệ thống')
  expect(sendChatMessageApi).toHaveBeenCalledTimes(1)
  expect(sendChatMessageApi).toHaveBeenCalledWith(expect.objectContaining({ message: 'SceneSearch giúp tôi làm gì?' }))
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
  expect(screen.queryByRole('group', { name: 'Bạn có thể hỏi' })).not.toBeInTheDocument()
})

it('sends a related question with history, hides stale suggestions while pending and ignores double clicks', async () => {
  sendChatMessageApi.mockResolvedValueOnce({ reply: 'Cách dùng mode', answer_ids: ['modes.compare'] })
  setup()
  send('Qwen khác SigLIP thế nào?')
  const group = await screen.findByRole('group', { name: 'Câu hỏi liên quan' })
  expect(within(group).getAllByRole('button').length).toBeLessThanOrEqual(3)
  expect(sendChatMessageApi).toHaveBeenCalledTimes(1)
  let finish
  sendChatMessageApi.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const next = within(group).getByRole('button', { name: 'Tôi nên viết câu tìm kiếm thế nào?' })
  fireEvent.click(next)
  fireEvent.click(next)
  expect(sendChatMessageApi).toHaveBeenCalledTimes(2)
  expect(sendChatMessageApi.mock.calls[1][0]).toEqual(expect.objectContaining({
    message: 'Tôi nên viết câu tìm kiếm thế nào?',
    history: [{ role: 'user', content: 'Qwen khác SigLIP thế nào?' }, { role: 'assistant', content: 'Cách dùng mode' }]
  }))
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
  expect(screen.queryByRole('group', { name: 'Câu hỏi liên quan' })).not.toBeInTheDocument()
  finish({ reply: 'Cách viết query', answer_ids: ['query.structure'] })
  await screen.findByText('Cách viết query')
  const updated = within(screen.getByRole('group', { name: 'Câu hỏi liên quan' }))
  expect(updated.getByRole('button', { name: 'Giúp tôi viết query tìm xe đỏ qua ngã tư.' })).toBeInTheDocument()
  expect(updated.queryByRole('button', { name: 'Điểm trên card có phải xác suất đúng không?' })).not.toBeInTheDocument()
})

it('does not suggest questions already asked in this conversation', async () => {
  sendChatMessageApi.mockResolvedValue({ reply: 'Hướng dẫn', answer_ids: ['overview.features'] })
  setup()
  fireEvent.click(screen.getByRole('button', { name: 'Tôi nên viết câu tìm kiếm thế nào?' }))
  const group = await screen.findByRole('group', { name: 'Câu hỏi liên quan' })
  expect(within(group).queryByRole('button', { name: 'Tôi nên viết câu tìm kiếm thế nào?' })).not.toBeInTheDocument()
})

it('refreshes related questions over three answers including clarification requests', async () => {
  sendChatMessageApi
    .mockResolvedValueOnce({ reply: 'Bạn muốn hỏi chức năng nào?', answer_ids: ['clarify.topic'], reply_source: 'clarification' })
    .mockResolvedValueOnce({ reply: 'Bạn muốn tìm cảnh nào?', answer_ids: ['clarify.scene'], reply_source: 'clarification' })
    .mockResolvedValueOnce({ reply: 'Đây là query nháp', answer_ids: ['query.draft'], suggested_queries: [{ text: 'Xe đỏ qua ngã tư', language: 'vi' }] })
  setup()
  send('Cái đó là sao?')
  let group = within(await screen.findByRole('group', { name: 'Câu hỏi liên quan' }))
  fireEvent.click(group.getByRole('button', { name: 'Tôi nên viết câu tìm kiếm thế nào?' }))
  await screen.findByText('Bạn muốn tìm cảnh nào?')
  group = within(screen.getByRole('group', { name: 'Câu hỏi liên quan' }))
  expect(group.queryByRole('button', { name: 'Tôi nên viết câu tìm kiếm thế nào?' })).not.toBeInTheDocument()
  fireEvent.click(group.getByRole('button', { name: 'Giúp tôi viết query tìm xe đỏ qua ngã tư.' }))
  await screen.findByText('Đây là query nháp')
  group = within(screen.getByRole('group', { name: 'Câu hỏi liên quan' }))
  expect(group.getByRole('button', { name: 'Vì sao tìm kiếm không có kết quả?' })).toBeInTheDocument()
  expect(screen.getAllByRole('group', { name: 'Câu hỏi liên quan' })).toHaveLength(1)
  expect(sendChatMessageApi).toHaveBeenCalledTimes(3)
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
})

it.each(['engineer', 'admin', null])('filters runtime followups for %s', async role => {
  useAuth.mockReturnValue({ user: role ? { role } : null, token: role ? 'session' : null, logout: vi.fn() })
  sendChatMessageApi.mockResolvedValue({ reply: 'Trạng thái', reply_source: 'runtime' })
  setup()
  send('Kiểm tra trạng thái')
  const group = within(await screen.findByRole('group', { name: 'Câu hỏi liên quan' }))
  expect(Boolean(group.queryByRole('button', { name: 'Có bao nhiêu tác vụ đang chờ?' }))).toBe(role === 'admin')
  expect(Boolean(group.queryByRole('button', { name: 'Embedding sẵn sàng chưa?' }))).toBe(Boolean(role))
})

it('never creates questions from unknown model output or an out-of-scope answer', async () => {
  sendChatMessageApi.mockResolvedValueOnce({ reply: 'Ngoài phạm vi', intent: 'out_of_scope', references: [{ id: 'query' }] })
  setup()
  send('Câu ngoài phạm vi')
  await screen.findByText('Ngoài phạm vi')
  expect(screen.queryByRole('group', { name: 'Câu hỏi liên quan' })).not.toBeInTheDocument()
  sendChatMessageApi.mockResolvedValueOnce({ reply: 'Không rõ nguồn', answer_ids: ['invented.answer'], related_questions: ['Câu tùy ý từ model'] })
  send('Câu khác')
  await screen.findByText('Không rõ nguồn')
  expect(screen.queryByRole('group', { name: 'Câu hỏi liên quan' })).not.toBeInTheDocument()
  expect(screen.queryByText('Câu tùy ý từ model')).not.toBeInTheDocument()
})

it('offers another topic when related questions are exhausted and keeps history when selected', async () => {
  sendChatMessageApi
    .mockResolvedValueOnce({ reply: 'Kiểm tra kết quả rỗng', answer_ids: ['empty.checks'] })
    .mockResolvedValueOnce({ reply: 'So sánh Qwen và SigLIP', answer_ids: ['modes.compare'] })
    .mockResolvedValueOnce({ reply: 'Gợi ý query xe đỏ', answer_ids: ['query.draft'] })
    .mockResolvedValueOnce({ reply: 'Các chức năng chính', answer_ids: ['overview.features'] })
  setup()
  send('Vì sao tìm kiếm không có kết quả?')
  await screen.findByText('Kiểm tra kết quả rỗng')
  send('Qwen khác SigLIP thế nào?')
  await screen.findByText('So sánh Qwen và SigLIP')
  send('Giúp tôi viết query tìm xe đỏ qua ngã tư.')
  await screen.findByText('Gợi ý query xe đỏ')
  const alternatives = within(screen.getByRole('group', { name: 'Bạn cũng có thể hỏi' }))
  expect(alternatives.getAllByRole('button')).toHaveLength(3)
  expect(screen.queryByRole('group', { name: 'Câu hỏi liên quan' })).not.toBeInTheDocument()
  expect(sendChatMessageApi).toHaveBeenCalledTimes(3)
  fireEvent.click(alternatives.getByRole('button', { name: 'SceneSearch giúp tôi làm gì?' }))
  await screen.findByText('Các chức năng chính')
  expect(sendChatMessageApi).toHaveBeenCalledTimes(4)
  expect(sendChatMessageApi.mock.calls[3][0]).toEqual(expect.objectContaining({
    message: 'SceneSearch giúp tôi làm gì?',
    history: [
      { role: 'user', content: 'Vì sao tìm kiếm không có kết quả?' },
      { role: 'assistant', content: 'Kiểm tra kết quả rỗng' },
      { role: 'user', content: 'Qwen khác SigLIP thế nào?' },
      { role: 'assistant', content: 'So sánh Qwen và SigLIP' },
      { role: 'user', content: 'Giúp tôi viết query tìm xe đỏ qua ngã tư.' },
      { role: 'assistant', content: 'Gợi ý query xe đỏ' }
    ]
  }))
  expect(screen.getByRole('group', { name: 'Câu hỏi liên quan' })).toBeInTheDocument()
  expect(screen.queryByRole('group', { name: 'Bạn cũng có thể hỏi' })).not.toBeInTheDocument()
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
})

it.each(['engineer', 'admin', null])('keeps cross-topic suggestions finite, unrepeated and suitable for %s', role => {
  const response = { answer_ids: ['query.draft'] }
  const asked = ['Vì sao tìm kiếm không có kết quả?', 'Qwen khác SigLIP thế nào?']
  let suggestions = followupQuestions(response, role, asked)
  expect(suggestions.kind).toBe('other')
  for (let turn = 0; turn < 20 && suggestions.questions.length; turn++) {
    expect(suggestions.questions.length).toBeLessThanOrEqual(3)
    for (const question of suggestions.questions) {
      expect(asked).not.toContain(question)
      expect(question).not.toBe('Tôi nên viết câu tìm kiếm thế nào?')
      expect(question).not.toBe('Giúp tôi viết query tìm xe đỏ qua ngã tư.')
      if (role !== 'admin') expect(question).not.toMatch(/Admin |tác vụ đang chờ|upload lại/)
      if (role !== 'engineer') expect(question).not.toMatch(/dataset/)
      if (role) expect(question).not.toContain('đăng ký')
    }
    asked.push(...suggestions.questions)
    suggestions = followupQuestions(response, role, asked)
  }
  expect(suggestions).toEqual({ kind: 'exhausted', questions: [] })
})

it('leaves free-text input available when all eligible suggestions are exhausted', async () => {
  const asked = []
  const response = { reply: 'Hướng dẫn đã xem', answer_ids: ['datasets.export'] }
  let next = followupQuestions(response, 'engineer', asked)
  for (let turn = 0; turn < 20 && next.questions.length; turn++) {
    asked.push(...next.questions)
    next = followupQuestions(response, 'engineer', asked)
  }
  expect(next.kind).toBe('exhausted')
  sendChatMessageApi.mockResolvedValue(response)
  setup()
  for (const question of asked) {
    const previousCalls = sendChatMessageApi.mock.calls.length
    send(question)
    await waitFor(() => expect(sendChatMessageApi).toHaveBeenCalledTimes(previousCalls + 1))
    await waitFor(() => expect(screen.getByRole('log')).toHaveAttribute('aria-busy', 'false'))
  }
  expect(screen.getByText('Bạn có thể nhập câu hỏi khác hoặc mô tả cảnh muốn tìm.')).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Câu hỏi cho trợ lý'), { target: { value: 'Tôi muốn hỏi thêm' } })
  expect(screen.getByRole('button', { name: 'Gửi câu hỏi' })).toBeEnabled()
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
})
