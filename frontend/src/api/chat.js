const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api/v1'

export const sendChatMessageApi = async ({ message, history = [], token, signal }) => {
  const response = await fetch(`${API_BASE}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ message, history }),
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
