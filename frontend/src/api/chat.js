const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api/v1'

export const sendChatMessageApi = async ({ message, history = [], queryContext = null, token, signal }) => {
  const response = await fetch(`${API_BASE}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ message, history, query_context: queryContext }),
    signal
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(typeof payload.detail === 'string' ? payload.detail : 'Chưa gửi được câu hỏi. Bạn kiểm tra kết nối hoặc thử lại sau.')
    error.status = response.status
    throw error
  }
  return payload
}

export const reviewSceneApi = async ({ sceneId, analyzeImages = false, analysisMode = 'quick', checkQuery = false, allowGeminiFallback = false, question = null, token, signal }) => {
  const response = await fetch(`${API_BASE}/chat/scene`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({
      scene_id: sceneId, analyze_images: analyzeImages, analysis_mode: analysisMode,
      check_query: checkQuery, question,
      ...(allowGeminiFallback ? { allow_gemini_fallback: true } : {})
    }),
    signal
  })
  const payload = await response.json().catch(() => ({}))
  if (response.status === 404) throw new Error('This ID did not match a published scene. Copy the Scene ID for the selected clip.')
  if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Scene review is temporarily unavailable.')
  return payload
}
