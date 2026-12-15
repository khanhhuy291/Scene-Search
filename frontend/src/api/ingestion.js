const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api/v1'

const parseResponse = async (response) => {
  let payload
  try { payload = await response.json() }
  catch { throw Object.assign(new Error('API returned an invalid response'), { status: response.ok ? 502 : response.status }) }
  if (!response.ok) {
    throw Object.assign(new Error(typeof payload.detail === 'string' ? payload.detail : `Request failed (${response.status})`), {
      status: response.status
    })
  }
  return payload
}

const authHeaders = (token) => (token ? { Authorization: `Bearer ${token}` } : {})

export const getIngestionStats = async ({ signal, token } = {}) => parseResponse(await fetch(`${API_BASE}/tasks/stats`, { signal, headers: authHeaders(token) }))

export const listIngestionJobs = async ({ status, signal, token, offset = 0, limit = 20 } = {}) => {
  const query = new URLSearchParams({ limit: String(limit), offset: String(offset) })
  if (status && status !== 'all') {
    query.set('status', status === 'reused' ? 'completed' : status)
    if (status === 'reused' || status === 'completed') {
      query.set('reused', String(status === 'reused'))
    }
  }
  const response = await fetch(`${API_BASE}/tasks?${query}`, {
    signal,
    headers: authHeaders(token)
  })
  return parseResponse(response)
}

export const getIngestionJob = async (taskId, { signal, token } = {}) => {
  const response = await fetch(`${API_BASE}/tasks/${taskId}`, {
    signal,
    headers: authHeaders(token)
  })
  return parseResponse(response)
}

export const deleteVideo = async (videoId, token) => {
  const response = await fetch(`${API_BASE}/videos/${videoId}`, {
    method: 'DELETE',
    headers: authHeaders(token)
  })
  return parseResponse(response)
}

const sendUpload = (url, body, { method, headers = {}, onProgress, signal, responseType }) => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(new DOMException('Upload aborted', 'AbortError')); return }
  const xhr = new XMLHttpRequest()
  const abort = () => xhr.abort()
  const finish = (error, value) => {
    signal?.removeEventListener('abort', abort)
    if (error) reject(error)
    else resolve(value)
  }
  xhr.open(method, url)
  xhr.responseType = responseType
  for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value)
  xhr.upload.onprogress = event => {
    if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100))
  }
  xhr.onload = () => {
    if (xhr.status >= 200 && xhr.status < 300) finish(null, xhr.response)
    else finish(Object.assign(new Error(typeof xhr.response?.detail === 'string' ? xhr.response.detail : `Upload failed (${xhr.status})`), { status: xhr.status }))
  }
  xhr.onerror = () => finish(Object.assign(new Error('Cannot reach the upload service'), { status: 0 }))
  xhr.onabort = () => finish(new DOMException('Upload aborted', 'AbortError'))
  signal?.addEventListener('abort', abort, { once: true })
  try { xhr.send(body) } catch (error) { finish(error) }
})

export const uploadVideo = async (file, onProgress, token, signal) => {
  const response = await fetch(`${API_BASE}/ingest/presigned-url`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ filename: file.name, content_type: file.type || 'video/mp4' })
  })
  // Multipart is only a compatibility path for servers without direct upload.
  if ([404, 405, 501].includes(response.status)) {
    const form = new FormData()
    form.append('file', file)
    return sendUpload(`${API_BASE}/ingest/upload`, form, { method: 'POST', headers: authHeaders(token), onProgress, signal, responseType: 'json' })
  }
  const { upload_url, video_id, raw_key } = await parseResponse(response)
  if (![upload_url, video_id, raw_key].every(value => typeof value === 'string' && value.trim())) {
    throw Object.assign(new Error('Invalid direct upload configuration'), { status: 502 })
  }
  await sendUpload(upload_url, file, {
    method: 'PUT', headers: file.type ? { 'Content-Type': file.type } : {}, onProgress, signal, responseType: 'text'
  })
  return parseResponse(await fetch(`${API_BASE}/ingest/process`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ video_id, raw_key, filename: file.name })
  }))
}
