import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import { ChatWidget } from '../components/chat/ChatWidget'
import { useAuth } from '../context/AuthContext'
import { DatasetProvider } from '../context/DatasetContext'
import { reviewSceneApi, sendChatMessageApi } from '../api/chat'
import { followupQuestions } from '../components/chat/suggestedQuestions'
import { attachSceneToChat } from '../components/chat/sceneAttachment'

vi.mock('../context/AuthContext', () => ({ useAuth: vi.fn() }))
vi.mock('../api/chat', () => ({ reviewSceneApi: vi.fn(), sendChatMessageApi: vi.fn() }))

function Location() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname}{location.search}</output>
}
function TestChat({ path = '/' }) {
  return <MemoryRouter initialEntries={[path]}><DatasetProvider><ChatWidget /><Location /></DatasetProvider></MemoryRouter>
}

function setup(path = '/') {
  const view = render(<TestChat path={path} />)
  fireEvent.click(screen.getByRole('button', { name: 'Open SceneSearch assistant' }))
  return view
}
function send(text) {
  fireEvent.change(screen.getByLabelText('Message for the assistant'), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
}

it('opens a scene locally and requests image analysis only when explicitly selected', async () => {
  const sceneId = '870dcfcf-e453-55e0-bc6c-f43468240136'
  const scene = { scene_id: sceneId, start_s: 0, end_s: 8, caption: 'Car at an intersection' }
  reviewSceneApi
    .mockResolvedValueOnce({ ...scene, status: 'metadata' })
    .mockResolvedValueOnce({ ...scene, status: 'analyzed', answer: 'Có đèn giao thông.', frame_count: 3, evidence_seconds: [4] })
  render(<TestChat />)
  act(() => attachSceneToChat(sceneId))
  await screen.findByText(scene.caption)
  expect(reviewSceneApi).toHaveBeenCalledTimes(1)
  expect(reviewSceneApi.mock.calls[0][0]).toEqual(expect.objectContaining({ sceneId, token: 'test-session' }))
  expect(reviewSceneApi.mock.calls[0][0].analyzeImages).toBeFalsy()

  const question = 'Có đèn đỏ không?'
  fireEvent.change(screen.getByLabelText('Message for the assistant'), { target: { value: question } })
  expect(reviewSceneApi).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Send to NVIDIA' }))
  await screen.findByText('Có đèn giao thông.')
  expect(reviewSceneApi.mock.calls[1][0]).toEqual(expect.objectContaining({ sceneId, analyzeImages: true, question }))
  expect(screen.getByText('Evidence: 4.00 s')).toBeInTheDocument()
  expect(sendChatMessageApi).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Detach scene' }))
  expect(screen.queryByText(scene.caption)).not.toBeInTheDocument()
})

it('attaches a scene ID from a Vietnamese question outside Search and keeps the question ready', async () => {
  const sceneId = '870dcfcf-e453-55e0-bc6c-f43468240136'
  const question = 'phân tích cảnh này giúp tôi'
  const scene = { scene_id: sceneId, start_s: 0, end_s: 8, caption: 'Car at an intersection' }
  reviewSceneApi
    .mockResolvedValueOnce({ ...scene, status: 'metadata' })
    .mockResolvedValueOnce({ ...scene, status: 'analyzed', answer: 'Có một ô tô.', frame_count: 3, evidence_seconds: [] })
  setup('/datasets')
  send(`${question} ${sceneId.toUpperCase()}`)
  await screen.findByText(scene.caption)
  expect(screen.getByTestId('location')).toHaveTextContent('/datasets')
  expect(screen.getByLabelText('Message for the assistant')).toHaveValue(question)
  expect(reviewSceneApi).toHaveBeenCalledTimes(1)
  expect(reviewSceneApi.mock.calls[0][0]).toEqual(expect.objectContaining({ sceneId }))
  expect(reviewSceneApi.mock.calls[0][0].analyzeImages).toBeFalsy()
  expect(sendChatMessageApi).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Send to NVIDIA' }))
  await screen.findByText('Có một ô tô.')
  expect(reviewSceneApi.mock.calls[1][0]).toEqual(expect.objectContaining({ sceneId, analyzeImages: true, question }))
})

it('asks for one ID when the message includes two different scenes', async () => {
  setup('/datasets')
  send('Phân tích 870dcfcf-e453-55e0-bc6c-f43468240136 và 07d967c5-f0f5-4311-b9f1-7dc3d40f0a97')
  expect(await screen.findByRole('alert')).toHaveTextContent('Enter one scene ID at a time.')
  expect(reviewSceneApi).not.toHaveBeenCalled()
  expect(sendChatMessageApi).not.toHaveBeenCalled()
})

it('opens the scene preview in chat and returns with the same scene and draft', async () => {
  const sceneId = '6235c843-7302-584b-abbe-353e5900d362'
  const playbackUrl = `/api/v1/media/clip/${sceneId}#t=12,20`
  reviewSceneApi.mockResolvedValue({
    scene_id: sceneId, start_s: 12, end_s: 20, caption: 'Rainy intersection', playback_url: playbackUrl, status: 'metadata'
  })
  setup('/datasets')
  send(`Có đèn giao thông không? ${sceneId}`)
  fireEvent.click(await screen.findByRole('button', { name: 'Open scene' }))

  expect(screen.getByLabelText('Scene preview')).toHaveAttribute('src', playbackUrl)
  expect(screen.getByTestId('location')).toHaveTextContent('/datasets')
  fireEvent.click(screen.getByRole('button', { name: 'Back to chat' }))
  expect(screen.queryByLabelText('Scene preview')).not.toBeInTheDocument()
  expect(screen.getByText('Rainy intersection')).toBeInTheDocument()
  expect(screen.getByLabelText('Message for the assistant')).toHaveValue('Có đèn giao thông không?')
  expect(reviewSceneApi).toHaveBeenCalledTimes(1)
})

it('requests motion analysis explicitly and opens playback at a cited time', async () => {
  const sceneId = '6235c843-7302-584b-abbe-353e5900d362'
  const clip = `/api/v1/media/clip/${sceneId}`
  const scene = { scene_id: sceneId, start_s: 12, end_s: 20, caption: 'Cars at an intersection', playback_url: `${clip}#t=12,20` }
  reviewSceneApi
    .mockResolvedValueOnce({ ...scene, status: 'metadata' })
    .mockResolvedValueOnce({ ...scene, status: 'analyzed', analysis_mode: 'motion', answer: 'The first car moves forward.', frame_count: 12, evidence_seconds: [13, 15.25] })
  setup()
  const question = 'Does the first car move forward?'
  send(`${question} ${sceneId}`)
  const motion = await screen.findByRole('radio', { name: 'Motion' })
  await waitFor(() => expect(motion).toBeEnabled())
  fireEvent.click(motion)
  expect(reviewSceneApi).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Send to NVIDIA' }))
  await screen.findByText('Motion analysis · 12 images')
  expect(reviewSceneApi.mock.calls[1][0]).toEqual(expect.objectContaining({ sceneId, analyzeImages: true, analysisMode: 'motion', question }))
  fireEvent.click(screen.getByRole('button', { name: '15.25 s' }))
  expect(screen.getByLabelText('Scene preview')).toHaveAttribute('src', `${clip}#t=15.25,20`)
  fireEvent.click(screen.getByRole('button', { name: 'Back to chat' }))
  expect(screen.getByLabelText('Message for the assistant')).toHaveValue('')
  expect(screen.getByText(question)).toBeInTheDocument()
})

it('prefills the search query and checks each condition only after an explicit click', async () => {
  const sceneId = '6235c843-7302-584b-abbe-353e5900d362'
  const query = 'Người đi bộ qua vạch từ trái sang phải'
  const scene = { scene_id: sceneId, start_s: 12, end_s: 20, caption: 'An intersection', playback_url: `/api/v1/media/clip/${sceneId}#t=12,20` }
  reviewSceneApi
    .mockResolvedValueOnce({ ...scene, status: 'metadata' })
    .mockResolvedValueOnce({ ...scene, status: 'analyzed', analysis_mode: 'motion', frame_count: 12, query_check: {
      verdict: 'unconfirmed', conditions: [
        { condition: 'Có người đi bộ', status: 'supported', evidence_seconds: [14] },
        { condition: 'Đi từ trái sang phải', status: 'unconfirmed', observation: 'Chỉ thấy người ở một ảnh.', evidence_seconds: [] }
      ]
    } })
  render(<TestChat />)
  act(() => attachSceneToChat(sceneId, { query }))
  await screen.findByText(scene.caption)
  expect(screen.getByLabelText('Message for the assistant')).toHaveValue(query)
  expect(reviewSceneApi).toHaveBeenCalledTimes(1)
  expect(reviewSceneApi.mock.calls[0][0].analyzeImages).toBeFalsy()
  fireEvent.click(screen.getByRole('radio', { name: 'Check query' }))
  expect(reviewSceneApi).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Send to NVIDIA' }))
  await screen.findByText('Full match unconfirmed')
  expect(reviewSceneApi.mock.calls[1][0]).toEqual(expect.objectContaining({ sceneId, question: query, checkQuery: true, analyzeImages: true, analysisMode: 'motion' }))
  const conditions = within(screen.getByRole('list', { name: 'Query conditions' }))
  expect(conditions.getByText('Supported')).toBeInTheDocument()
  expect(conditions.getByText('Unconfirmed')).toBeInTheDocument()
  fireEvent.click(conditions.getByRole('button', { name: '14.00 s' }))
  expect(screen.getByLabelText('Scene preview')).toHaveAttribute('src', `/api/v1/media/clip/${sceneId}#t=14,20`)
})

it('keeps a follow-up typed while scene analysis is still running', async () => {
  const sceneId = '6235c843-7302-584b-abbe-353e5900d362'
  const scene = { scene_id: sceneId, start_s: 12, end_s: 20, caption: 'Cars at an intersection' }
  let finishAnalysis
  reviewSceneApi
    .mockResolvedValueOnce({ ...scene, status: 'metadata' })
    .mockImplementationOnce(() => new Promise(resolve => { finishAnalysis = resolve }))
  setup()
  send(`Có ô tô không? ${sceneId}`)
  await screen.findByText(scene.caption)
  fireEvent.click(screen.getByRole('button', { name: 'Send to NVIDIA' }))
  const composer = screen.getByLabelText('Message for the assistant')
  fireEvent.change(composer, { target: { value: 'Có đèn đỏ không?' } })
  await act(async () => finishAnalysis({ ...scene, status: 'analyzed', answer: 'Có một ô tô.', frame_count: 3, evidence_seconds: [14] }))
  expect(screen.getByText('Có một ô tô.')).toBeInTheDocument()
  expect(composer).toHaveValue('Có đèn đỏ không?')
})

it('explains an NVIDIA outage and keeps the query available for a manual retry', async () => {
  const sceneId = '6235c843-7302-584b-abbe-353e5900d362'
  const scene = { scene_id: sceneId, start_s: 12, end_s: 20, caption: 'Cars at an intersection' }
  const query = 'Rainy day without people'
  reviewSceneApi
    .mockResolvedValueOnce({ ...scene, status: 'metadata' })
    .mockResolvedValueOnce({ ...scene, status: 'unavailable', failure_reason: 'provider_unavailable' })
  setup()
  send(`${query} ${sceneId}`)
  await screen.findByText(scene.caption)
  fireEvent.click(screen.getByRole('radio', { name: 'Check query' }))
  fireEvent.click(screen.getByRole('button', { name: 'Send to NVIDIA' }))
  expect(await screen.findByText('NVIDIA is temporarily unavailable. Your query is ready to retry.')).toBeInTheDocument()
  expect(screen.getByLabelText('Message for the assistant')).toHaveValue(query)
  expect(screen.getByRole('radio', { name: 'Check query' })).toBeChecked()
  expect(screen.getByRole('button', { name: 'Send to NVIDIA' })).toBeEnabled()
  expect(reviewSceneApi).toHaveBeenCalledTimes(2)
})

it('discloses Gemini before sending and identifies a Gemini analysis result', async () => {
  const sceneId = '6235c843-7302-584b-abbe-353e5900d362'
  const scene = { scene_id: sceneId, start_s: 12, end_s: 20, caption: 'An intersection', gemini_fallback_enabled: true }
  reviewSceneApi
    .mockResolvedValueOnce({ ...scene, status: 'metadata' })
    .mockResolvedValueOnce({
      ...scene, status: 'analyzed', analysis_provider: 'gemini',
      answer: 'A car is visible.', frame_count: 1, evidence_seconds: [12]
    })
  setup()
  send(`Is there a car? ${sceneId}`)
  expect(await screen.findByText(/Gemini may receive them/)).toBeInTheDocument()
  expect(reviewSceneApi.mock.calls[0][0].allowGeminiFallback).toBeUndefined()
  fireEvent.click(screen.getByRole('button', { name: 'Analyze scene' }))

  expect(reviewSceneApi.mock.calls[1][0]).toEqual(expect.objectContaining({
    sceneId, analyzeImages: true, allowGeminiFallback: true
  }))
  expect(await screen.findByText('Analyzed with Gemini backup')).toBeInTheDocument()
  expect(screen.getByText('Evidence: 12.00 s')).toBeInTheDocument()
})

it('keeps the attached scene in the active draft after analysis and playback', async () => {
  const sceneId = '6235c843-7302-584b-abbe-353e5900d362'
  const videoId = '07d967c5-f0f5-4311-b9f1-7dc3d40f0a97'
  const scene = { scene_id: sceneId, video_id: videoId, start_s: 12, end_s: 20, caption: 'Stored caption for the selected scene', playback_url: `/api/v1/media/clip/${sceneId}#t=12,20` }
  const query = 'Cars in rain'
  const draft = { status: 'draft', createdBy: 'engineer-1', items: [], queryHistory: [] }
  window.localStorage.setItem('scenesearch_datasets_v3', JSON.stringify({
    datasets: [{ ...draft, id: 'other-draft' }, { ...draft, id: 'active-draft' }], activeDraftId: 'active-draft'
  }))
  reviewSceneApi
    .mockResolvedValueOnce({ ...scene, status: 'metadata' })
    .mockResolvedValueOnce({ ...scene, status: 'analyzed', answer: 'AI observation', frame_count: 3, evidence_seconds: [14] })
  render(<TestChat />)
  act(() => attachSceneToChat(sceneId, { query, requiredConcepts: ['car'], modelVersion: 'test-model' }))
  await screen.findByText(scene.caption)
  fireEvent.click(screen.getByRole('button', { name: 'Send to NVIDIA' }))
  await screen.findByText('AI observation')
  fireEvent.click(screen.getByRole('button', { name: 'Open scene' }))
  fireEvent.click(screen.getByRole('button', { name: 'Back to chat' }))
  fireEvent.click(screen.getByRole('button', { name: 'Keep in Draft' }))

  await screen.findByText('In Dataset Draft')
  await waitFor(() => {
    const stored = JSON.parse(window.localStorage.getItem('scenesearch_dataset_drafts_v1'))
    expect(stored.activeDraftId).toBe('active-draft')
    expect(stored.datasets[0].items).toEqual([])
    expect(stored.datasets[1].items).toEqual([expect.objectContaining({ id: sceneId, videoId, startSeconds: 12, endSeconds: 20, description: scene.caption, query, requiredConcepts: ['car'] })])
  })
  expect(reviewSceneApi).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('button', { name: 'Keep in Draft' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('link', { name: 'Open Dataset Draft' }))
  expect(screen.getByTestId('location')).toHaveTextContent('/datasets/draft')
})

it('offers scene analysis to an admin without enabling draft edits', async () => {
  const sceneId = '6235c843-7302-584b-abbe-353e5900d362'
  useAuth.mockReturnValue({ user: { id: 'admin-1', role: 'admin' }, token: 'admin-session' })
  reviewSceneApi.mockResolvedValue({ scene_id: sceneId, video_id: '07d967c5-f0f5-4311-b9f1-7dc3d40f0a97', start_s: 12, end_s: 20, caption: 'Rainy scene', status: 'metadata' })
  setup()
  send(sceneId)
  await screen.findByText('Rainy scene')
  expect(screen.queryByRole('button', { name: 'Keep in Draft' })).not.toBeInTheDocument()
})

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.removeItem('scenesearch_datasets_v3')
  localStorage.removeItem('scenesearch_dataset_drafts_v1')
  useAuth.mockReturnValue({ user: { id: 'engineer-1', role: 'engineer' }, token: 'test-session', logout: vi.fn() })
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
  fireEvent.click(screen.getByRole('button', { name: 'Clear conversation' }))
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
  view.rerender(<TestChat />)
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
  const related = within(screen.getByRole('group', { name: 'Related questions' }))
  expect(related.getByRole('button', { name: 'Giúp tôi viết query tìm xe đỏ qua ngã tư.' })).toBeInTheDocument()
  expect(screen.getByLabelText('Message for the assistant')).toBeEnabled()
})

it('only navigates to search when the user selects a suggested query', async () => {
  sendChatMessageApi.mockResolvedValue({ reply: 'Gợi ý cho bạn', suggested_queries: [{ text: 'A red car & a bus', language: 'en' }] })
  setup()
  send('Viết query xe đỏ')
  const link = await screen.findByRole('link', { name: 'Use this query' })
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
  fireEvent.click(screen.getByRole('button', { name: 'Clear conversation' }))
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
  expect(screen.getByText('Videos available for search: Unavailable')).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Unsafe' })).not.toBeInTheDocument()
  expect(screen.getByText('Đang dùng hướng dẫn có sẵn')).toBeInTheDocument()
})

it('keeps guests on the login route for suggested searches', async () => {
  useAuth.mockReturnValue({ user: null, token: null, logout: vi.fn() })
  sendChatMessageApi.mockResolvedValue({ reply: 'Gợi ý', suggested_queries: [{ text: 'Xe đỏ', language: 'vi' }] })
  setup()
  send('Tìm xe đỏ')
  const link = await screen.findByRole('link', { name: 'Sign in to search' })
  expect(link.getAttribute('href')).toBe('/auth')
  expect(screen.queryByRole('link', { name: 'Use this query' })).not.toBeInTheDocument()
})

it('shows a request error without inventing an assistant answer', async () => {
  sendChatMessageApi.mockRejectedValue(new Error('Dịch vụ tạm dừng'))
  setup()
  send('Cách tìm?')
  expect(await screen.findByRole('alert')).toHaveTextContent('The assistant could not be reached. Please try again.')
  expect(screen.queryByText('Hướng dẫn từ hệ thống')).not.toBeInTheDocument()
})

it.each([
  ['engineer', 'Làm sao lưu scene thành dataset?'],
  ['admin', 'Admin nạp video mới như thế nào?'],
  [null, 'Tôi đăng ký tài khoản như thế nào?']
])('shows four starter questions appropriate for %s without calling the API', (role, expected) => {
  useAuth.mockReturnValue({ user: role ? { role } : null, token: role ? 'session' : null, logout: vi.fn() })
  setup()
  const suggestions = within(screen.getByRole('group', { name: 'Suggested questions' }))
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
  expect(screen.queryByRole('group', { name: 'Suggested questions' })).not.toBeInTheDocument()
})

it('sends a related question with history, hides stale suggestions while pending and ignores double clicks', async () => {
  sendChatMessageApi.mockResolvedValueOnce({ reply: 'Cách dùng mode', answer_ids: ['modes.compare'] })
  setup()
  send('Qwen khác SigLIP thế nào?')
  const group = await screen.findByRole('group', { name: 'Related questions' })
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
  expect(screen.queryByRole('group', { name: 'Related questions' })).not.toBeInTheDocument()
  finish({ reply: 'Cách viết query', answer_ids: ['query.structure'] })
  await screen.findByText('Cách viết query')
  const updated = within(screen.getByRole('group', { name: 'Related questions' }))
  expect(updated.getByRole('button', { name: 'Giúp tôi viết query tìm xe đỏ qua ngã tư.' })).toBeInTheDocument()
  expect(updated.queryByRole('button', { name: 'Điểm trên card có phải xác suất đúng không?' })).not.toBeInTheDocument()
})

it('does not suggest questions already asked in this conversation', async () => {
  sendChatMessageApi.mockResolvedValue({ reply: 'Hướng dẫn', answer_ids: ['overview.features'] })
  setup()
  fireEvent.click(screen.getByRole('button', { name: 'Tôi nên viết câu tìm kiếm thế nào?' }))
  const group = await screen.findByRole('group', { name: 'Related questions' })
  expect(within(group).queryByRole('button', { name: 'Tôi nên viết câu tìm kiếm thế nào?' })).not.toBeInTheDocument()
})

it('refreshes related questions over three answers including clarification requests', async () => {
  sendChatMessageApi
    .mockResolvedValueOnce({ reply: 'Bạn muốn hỏi chức năng nào?', answer_ids: ['clarify.topic'], reply_source: 'clarification' })
    .mockResolvedValueOnce({ reply: 'Bạn muốn tìm cảnh nào?', answer_ids: ['clarify.scene'], reply_source: 'clarification' })
    .mockResolvedValueOnce({ reply: 'Đây là query nháp', answer_ids: ['query.draft'], suggested_queries: [{ text: 'Xe đỏ qua ngã tư', language: 'vi' }] })
  setup()
  send('Cái đó là sao?')
  let group = within(await screen.findByRole('group', { name: 'Related questions' }))
  fireEvent.click(group.getByRole('button', { name: 'Tôi nên viết câu tìm kiếm thế nào?' }))
  await screen.findByText('Bạn muốn tìm cảnh nào?')
  group = within(screen.getByRole('group', { name: 'Related questions' }))
  expect(group.queryByRole('button', { name: 'Tôi nên viết câu tìm kiếm thế nào?' })).not.toBeInTheDocument()
  fireEvent.click(group.getByRole('button', { name: 'Giúp tôi viết query tìm xe đỏ qua ngã tư.' }))
  await screen.findByText('Đây là query nháp')
  group = within(screen.getByRole('group', { name: 'Related questions' }))
  expect(group.getByRole('button', { name: 'Vì sao tìm kiếm không có kết quả?' })).toBeInTheDocument()
  expect(screen.getAllByRole('group', { name: 'Related questions' })).toHaveLength(1)
  expect(sendChatMessageApi).toHaveBeenCalledTimes(3)
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
})

it.each(['engineer', 'admin', null])('filters runtime followups for %s', async role => {
  useAuth.mockReturnValue({ user: role ? { role } : null, token: role ? 'session' : null, logout: vi.fn() })
  sendChatMessageApi.mockResolvedValue({ reply: 'Trạng thái', reply_source: 'runtime' })
  setup()
  send('Kiểm tra trạng thái')
  const group = within(await screen.findByRole('group', { name: 'Related questions' }))
  expect(Boolean(group.queryByRole('button', { name: 'Có bao nhiêu tác vụ đang chờ?' }))).toBe(role === 'admin')
  expect(Boolean(group.queryByRole('button', { name: 'Embedding sẵn sàng chưa?' }))).toBe(Boolean(role))
})

it('never creates questions from unknown model output or an out-of-scope answer', async () => {
  sendChatMessageApi.mockResolvedValueOnce({ reply: 'Ngoài phạm vi', intent: 'out_of_scope', references: [{ id: 'query' }] })
  setup()
  send('Câu ngoài phạm vi')
  await screen.findByText('Ngoài phạm vi')
  expect(screen.queryByRole('group', { name: 'Related questions' })).not.toBeInTheDocument()
  sendChatMessageApi.mockResolvedValueOnce({ reply: 'Không rõ nguồn', answer_ids: ['invented.answer'], related_questions: ['Câu tùy ý từ model'] })
  send('Câu khác')
  await screen.findByText('Không rõ nguồn')
  expect(screen.queryByRole('group', { name: 'Related questions' })).not.toBeInTheDocument()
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
  const alternatives = within(screen.getByRole('group', { name: 'You can also ask' }))
  expect(alternatives.getAllByRole('button')).toHaveLength(3)
  expect(screen.queryByRole('group', { name: 'Related questions' })).not.toBeInTheDocument()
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
  expect(screen.getByRole('group', { name: 'Related questions' })).toBeInTheDocument()
  expect(screen.queryByRole('group', { name: 'You can also ask' })).not.toBeInTheDocument()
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
  expect(screen.getByText('You can enter another question or describe a scene you want to find.')).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Message for the assistant'), { target: { value: 'Tôi muốn hỏi thêm' } })
  expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled()
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
})
