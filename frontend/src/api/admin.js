const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api/v1'

const parseResponse = async (response) => {
  let payload
  try {
    payload = await response.json()
  } catch {
    throw Object.assign(new Error(response.ok ? 'API returned an invalid JSON response' : `Request failed (${response.status})`), { status: response.status })
  }
  if (!response.ok) {
    const detail = payload.detail
    throw Object.assign(new Error(typeof detail === 'string' ? detail : `Request failed (${response.status})`), { status: response.status })
  }
  return payload
}

const authHeaders = (token) => ({
  Authorization: `Bearer ${token}`
})

export const getAdminTelemetry = async (token, signal) => {
  const response = await fetch(`${API_BASE}/admin/telemetry`, {
    signal,
    headers: authHeaders(token)
  })
  return parseResponse(response)
}

export const getEvalReport = async (token, signal) => {
  const response = await fetch(`${API_BASE}/admin/eval`, {
    headers: authHeaders(token),
    signal
  })
  return parseResponse(response)
}

export const getEmbeddingModelStatus = async (token) => {
  const response = await fetch(`${API_BASE}/admin/embedding-model`, {
    headers: authHeaders(token)
  })
  return parseResponse(response)
}

export const getIngestionReadiness = async (token, signal) => {
  const response = await fetch(`${API_BASE}/admin/ingestion-readiness`, {
    headers: authHeaders(token),
    signal
  })
  return parseResponse(response)
}

export const loadEmbeddingModel = async (token, signal) => {
  const response = await fetch(`${API_BASE}/admin/embedding-model/load`, {
    method: 'POST',
    signal,
    headers: authHeaders(token)
  })
  return parseResponse(response)
}

export const getSystemTraces = async (token, { limit = 50, offset = 0, q, traceType, signal } = {}) => {
  const params = new URLSearchParams()
  if (limit) params.set('limit', String(limit))
  params.set('offset', String(offset))
  if (q) params.set('q', q)
  if (traceType) params.set('trace_type', traceType)
  const query = params.toString() ? `?${params.toString()}` : ''
  const response = await fetch(`${API_BASE}/admin/traces${query}`, {
    signal,
    headers: authHeaders(token)
  })
  return parseResponse(response)
}

export const getSystemTraceDetail = async (token, traceId) => {
  const response = await fetch(`${API_BASE}/admin/traces/${traceId}`, {
    headers: authHeaders(token)
  })
  return parseResponse(response)
}

export const clearSystemTraces = async (token) => {
  const response = await fetch(`${API_BASE}/admin/traces`, {
    method: 'DELETE',
    headers: authHeaders(token)
  })
  return parseResponse(response)
}
