import { datasetListParams } from '../lib/datasetFilters'

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api/v1'

const requestJson = async (path, token, { signal, payload, method } = {}) => {
  const response = await fetch(`${API_BASE}/datasets${path ? `${path.startsWith('?') ? '' : '/'}${path}` : ''}`, {
    method: method || (payload ? 'POST' : 'GET'),
    credentials: 'include',
    signal,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    ...(payload ? { body: JSON.stringify(payload) } : {})
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    const detail = error.detail
    const caught = new Error(typeof detail === 'string' ? detail : `Request failed (${response.status})`)
    caught.status = response.status
    throw caught
  }
  return response.status === 204 ? null : response.json()
}

export const prepareDatasetExport = (payload, token, signal) => requestJson('export', token, { payload, signal })
export const prepareMediaDownload = (payload, token, signal) => requestJson('download', token, { payload, signal })
export const getExportLimits = (token, signal) => requestJson('export-limits', token, { signal })

export const startDownload = async (downloadId, signal) => {
  const url = `${API_BASE}/datasets/download/${encodeURIComponent(downloadId)}`
  const response = await fetch(url, { method: 'HEAD', credentials: 'include', signal })
  if (!response.ok) {
    const error = new Error(`Download unavailable (${response.status}); sign in again or prepare a new download.`)
    error.status = response.status
    throw error
  }
  if (signal?.aborted) return
  const link = document.createElement('a')
  link.href = url
  document.body.appendChild(link)
  link.click()
  link.remove()
}

export const listSavedDatasets = (page, token, signal, filters) => requestJson(`?${datasetListParams(page, filters)}`, token, { signal })
export const getSavedDataset = (id, token, signal) => requestJson(encodeURIComponent(id), token, { signal })
export const createSavedDataset = (payload, token, signal) => requestJson('', token, { payload, signal })
export const updateSavedDataset = (id, payload, token, signal) => requestJson(encodeURIComponent(id), token, { payload, signal, method: 'PUT' })
export const importSavedDataset = (payload, token, signal) => requestJson('import', token, { payload, signal })
export const prepareSavedDatasetExport = (id, payload, token, signal) => requestJson(`${encodeURIComponent(id)}/export`, token, { payload, signal })

export const deleteSavedDataset = (id, version, token, signal) => requestJson(`${encodeURIComponent(id)}?version=${version}`, token, { method: 'DELETE', signal })
