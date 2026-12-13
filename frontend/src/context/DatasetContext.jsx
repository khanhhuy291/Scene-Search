import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { DatasetExportDialog } from '../components/datasets/DatasetExportDialog'
import { createSavedDataset, deleteSavedDataset, getSavedDataset, importSavedDataset, updateSavedDataset } from '../api/datasets'
import { useAuth } from './AuthContext'

const LEGACY_KEY = 'scenesearch_datasets_v3'
const DRAFT_KEY = 'scenesearch_dataset_drafts_v1'
const DatasetContext = createContext(null)
const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key) || 'null') || fallback }
  catch { return fallback }
}
const legacyStore = () => {
  const value = read(LEGACY_KEY, {})
  return { datasets: Array.isArray(value.datasets) ? value.datasets : [], activeDraftId: value.activeDraftId || null }
}
const initialStore = () => {
  const value = read(DRAFT_KEY, null)
  if (value && Array.isArray(value.datasets)) return { ...value, mappings: value.mappings || {} }
  const legacy = legacyStore()
  return { datasets: legacy.datasets.filter(item => item.status === 'draft' && typeof item.createdBy === 'string'), activeDraftId: legacy.activeDraftId, mappings: {} }
}
const emptyDraft = user => ({
  id: `ds_${crypto.randomUUID()}`, status: 'draft', queryHistory: [], items: [],
  createdBy: user.id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), modelVersion: ''
})
const sceneToItem = (scene, meta) => ({
  ...scene, entityType: scene.entityType || scene.entity_type || 'unknown',
  query: meta.query || scene.query || '', requiredConcepts: meta.requiredConcepts || scene.requiredConcepts || [],
  excludedConcepts: meta.excludedConcepts || scene.excludedConcepts || [], addedAt: new Date().toISOString()
})
const snapshotFields = ['description', 'timestamp', 'query', 'weather', 'timeOfDay', 'sceneType', 'objects', 'confirmed', 'denied', 'requiredConcepts', 'excludedConcepts', 'keyframesMatched', 'addedAt', 'originalStartSeconds', 'originalEndSeconds']
const content = dataset => ({
  query_history: dataset.queryHistory || [], model_version: dataset.modelVersion || '',
  items: dataset.items.map(item => ({
    point_id: item.id, video_id: item.videoId || null, entity_type: item.entityType || item.entity_type || 'unknown',
    start_seconds: item.startSeconds ?? null, end_seconds: item.endSeconds ?? null,
    metadata: Object.fromEntries(snapshotFields.filter(key => item[key] !== undefined && item[key] !== null).map(key => [key, item[key]]))
  }))
})
export const fromServerDataset = (dataset, owner) => ({
  id: dataset.id, serverId: dataset.id, version: dataset.version, createdBy: owner,
  primaryQuery: dataset.primary_query ?? dataset.query_history?.find(query => query.trim()) ?? null,
  queryCount: dataset.query_count ?? dataset.query_history?.filter(query => query.trim()).length ?? 0,
  status: dataset.status, queryHistory: dataset.query_history || [], modelVersion: dataset.model_version || '',
  createdAt: dataset.created_at, savedAt: dataset.saved_at, updatedAt: dataset.updated_at, lastExportAt: dataset.last_export_at,
  itemCount: dataset.item_count, videoCount: dataset.video_count, sourceError: dataset.source_error,
  items: dataset.items?.map(item => ({
    ...item.metadata, id: item.point_id, videoId: item.video_id, entityType: item.entity_type,
    startSeconds: item.start_seconds ?? item.metadata.originalStartSeconds,
    endSeconds: item.end_seconds ?? item.metadata.originalEndSeconds,
    thumbnail: item.thumbnail, previewUrl: item.preview_url, available: item.available,
    verifiedSnapshot: item.verified_snapshot
  }))
})

export const DatasetProvider = ({ children }) => {
  const { user, token } = useAuth()
  const [store, setStore] = useState(initialStore)
  const [exportTarget, setExportTarget] = useState(null)
  const [saveError, setSaveError] = useState(null)
  const [deletion, setDeletion] = useState(null)
  const deleteRequest = useRef(null)
  const [saving, setSaving] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importResults, setImportResults] = useState([])
  const [revision, setRevision] = useState(0)
  const requests = useRef(new Set())
  const saveRequest = useRef(null)
  const importRequest = useRef(null)
  const session = `${user?.id || ''}:${token || ''}`
  const currentSession = useRef(session)
  currentSession.current = session
  const { datasets, activeDraftId } = store

  useEffect(() => { localStorage.setItem(DRAFT_KEY, JSON.stringify(store)) }, [store])
  useEffect(() => {
    setExportTarget(null); setSaveError(null); setSaving(false); setImporting(false); setImportResults([])
    saveRequest.current = null; importRequest.current = null; deleteRequest.current = null; setDeletion(null)
    const pending = requests.current
    return () => { pending.forEach(controller => controller.abort()); pending.clear() }
  }, [session])
  const request = useCallback(async operation => {
    const controller = new AbortController()
    const started = currentSession.current
    requests.current.add(controller)
    try {
      const result = await operation(controller.signal)
      if (controller.signal.aborted || started !== currentSession.current) throw new DOMException('Session changed', 'AbortError')
      return result
    } finally { requests.current.delete(controller) }
  }, [])

  useEffect(() => {
    if (!ready) return
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ datasets, activeDraftId }))
  }, [datasets, activeDraftId, ready])

  const activeDraft = useMemo(() => {
    if (!activeDraftId || !user) return null
    return datasets.find((d) => d.id === activeDraftId && d.status === 'draft' && d.createdBy === user.id) || null
  }, [datasets, activeDraftId, user])

  const ensureDraft = useCallback(() => {
    if (!user || user.role !== 'engineer') {
      throw new Error('Sign in as an engineer to build a dataset.')
    }
    if (activeDraft) return activeDraft
    const existing = datasets.find((d) => d.status === 'draft' && d.createdBy === user.id)
    if (existing) {
      setActiveDraftId(existing.id)
      return existing
    }
    const draft = emptyDraft(user)
    setDatasets((prev) => [draft, ...prev])
    setActiveDraftId(draft.id)
    return draft
  }, [activeDraft, datasets, user])

  const sceneToItem = (scene, meta = {}) => ({
    id: scene.id,
    videoId: scene.videoId,
    description: scene.description,
    timestamp: scene.timestamp,
    startSeconds: scene.startSeconds,
    endSeconds: scene.endSeconds,
    thumbnail: scene.thumbnail,
    previewUrl: scene.previewUrl,
    videoUrl: scene.previewUrl || scene.videoUrl || null,
    keyframesMatched: scene.keyframesMatched,
    confirmed: scene.confirmed || [],
    denied: scene.denied || [],
    weather: scene.weather,
    timeOfDay: scene.timeOfDay,
    objects: scene.objects || [],
    query: meta.query || '',
    requiredConcepts: meta.requiredConcepts || [],
    excludedConcepts: meta.excludedConcepts || [],
    addedAt: new Date().toISOString()
  })

  const addItem = useCallback(
    (scene, meta = {}) => {
      if (!user || user.role !== 'engineer') {
        throw new Error('Only engineers can mark moments relevant.')
      }
      const draft = ensureDraft()
      if (draft.items.some((item) => item.id === scene.id)) return { draft, added: 0 }

      const item = sceneToItem(scene, meta)

      setDatasets((prev) =>
        prev.map((d) => {
          if (d.id !== draft.id || d.items.some((existing) => existing.id === item.id)) return d
          const queryHistory =
            meta.query && !d.queryHistory.includes(meta.query)
              ? [...d.queryHistory, meta.query]
              : d.queryHistory
          return {
            ...d,
            items: [...d.items, item],
            queryHistory,
            modelVersion: meta.modelVersion || d.modelVersion,
            updatedAt: new Date().toISOString()
          }
        })
      )
      return { draft, added: 1 }
    },
    [ensureDraft, user]
  )

  /** Add every scene not already in the active draft (one state update). */
  const addItems = useCallback(
    (scenes = [], meta = {}) => {
      if (!user || user.role !== 'engineer') {
        throw new Error('Only engineers can mark moments relevant.')
      }
      if (!scenes.length) return { added: 0, skipped: 0 }

      const draft = ensureDraft()
      const existingIds = new Set(draft.items.map((item) => item.id))
      const newcomers = scenes.filter((scene) => scene?.id && !existingIds.has(scene.id))
      const skipped = scenes.length - newcomers.length

      if (newcomers.length === 0) {
        return { draft, added: 0, skipped }
      }

      const newItems = newcomers.map((scene) => sceneToItem(scene, meta))

      setDatasets((prev) =>
        prev.map((d) => {
          if (d.id !== draft.id) return d
          const queryHistory =
            meta.query && !d.queryHistory.includes(meta.query)
              ? [...d.queryHistory, meta.query]
              : d.queryHistory
          return {
            ...d,
            items: [...d.items, ...newItems],
            queryHistory,
            modelVersion: meta.modelVersion || d.modelVersion,
            updatedAt: new Date().toISOString()
          }
        })
      )
      return { draft, added: newcomers.length, skipped }
    },
    [ensureDraft, user]
  )

  const removeItem = useCallback(
    (itemId, datasetId = null) => {
      const targetId = datasetId || activeDraftId
      setDatasets((prev) =>
        prev.map((d) => {
          if (d.id !== targetId) return d
          if (d.status !== 'draft' && d.status !== 'ready') return d
          return {
            ...d,
            items: d.items.filter((item) => item.id !== itemId),
            updatedAt: new Date().toISOString()
          }
        })
      )
    },
    [activeDraftId]
  )

  /** Finalize the open draft so it appears in the download picker. Still downloadable while draft. */
  const saveDataset = useCallback(() => {
    if (!user || user.role !== 'engineer') {
      throw new Error('Only engineers can save a dataset.')
  const activeDraft = useMemo(() => user?.role === 'engineer' ? (
    datasets.find(item => item.id === activeDraftId && item.createdBy === user.id && item.status === 'draft')
    || datasets.find(item => item.createdBy === user.id && item.status === 'draft') || null
  ) : null, [activeDraftId, datasets, user])
  const addItems = useCallback((scenes = [], meta = {}) => {
    if (user?.role !== 'engineer') throw new Error('Only engineers can select moments.')
    const draft = activeDraft || emptyDraft(user)
    const identifiers = new Set(draft.items.map(item => item.id))
    const newcomers = scenes.filter(scene => {
      if (!scene?.id || identifiers.has(scene.id)) return false
      identifiers.add(scene.id); return true
    })
    if (!newcomers.length) return { added: 0, skipped: scenes.length }
    setStore(previous => {
      const exists = previous.datasets.some(item => item.id === draft.id)
      const updated = { ...draft, items: [...draft.items, ...newcomers.map(scene => sceneToItem(scene, meta))],
        queryHistory: meta.query && !draft.queryHistory.includes(meta.query) ? [...draft.queryHistory, meta.query] : draft.queryHistory,
        modelVersion: meta.modelVersion || draft.modelVersion, updatedAt: new Date().toISOString() }
      return { ...previous, datasets: exists ? previous.datasets.map(item => item.id === draft.id ? updated : item) : [...previous.datasets, updated], activeDraftId: draft.id }
    })
    return { draft, added: newcomers.length, skipped: scenes.length - newcomers.length }
  }, [activeDraft, user])
  const addItem = useCallback((scene, meta = {}) => addItems([scene], meta), [addItems])
  const removeItem = useCallback((itemId, datasetId = null) => {
    if (user?.role !== 'engineer') return
    const target = datasetId || activeDraft?.id
    setStore(previous => ({ ...previous, datasets: previous.datasets.map(dataset =>
      dataset.id === target && dataset.createdBy === user.id && dataset.status === 'draft'
        ? { ...dataset, items: dataset.items.filter(item => item.id !== itemId), updatedAt: new Date().toISOString() } : dataset
    ) }))
  }, [activeDraft, user])
  const loadSavedDataset = useCallback(async id => fromServerDataset(
    await request(signal => getSavedDataset(store.mappings[user?.id]?.[id] || id, token, signal)), user?.id
  ), [request, token, user?.id, store.mappings])
  const reopenAsDraft = useCallback(async id => {
    if (user?.role !== 'engineer') throw new Error('Only engineers may edit datasets.')
    const existing = datasets.find(item => item.serverId === id && item.createdBy === user.id)
    if (existing) { setStore(previous => ({ ...previous, activeDraftId: existing.id })); return }
    const saved = await loadSavedDataset(id)
    const draft = { ...saved, id: `edit_${saved.id}`, serverId: saved.id, status: 'draft' }
    setStore(previous => ({ ...previous, activeDraftId: draft.id,
      datasets: [...previous.datasets.filter(item => item.id !== draft.id), draft] }))
  }, [datasets, loadSavedDataset, user])
  const saveDataset = useCallback(async () => {
    if (saveRequest.current) return (await saveRequest.current).id
    if (!activeDraft || user?.role !== 'engineer' || !activeDraft.items.length) throw new Error('Select at least one moment before saving.')
    const draft = activeDraft
    const payload = content(draft)
    const started = session
    setSaving(true); setSaveError(null)
    const operation = request(signal => draft.serverId
      ? updateSavedDataset(draft.serverId, { ...payload, version: draft.version }, token, signal)
      : createSavedDataset({ ...payload, client_reference: draft.id }, token, signal))
    saveRequest.current = operation
    try {
      const saved = await operation
      setStore(previous => {
        const latest = previous.datasets.find(item => item.id === draft.id)
        const changed = latest && latest !== draft
        return { ...previous, activeDraftId: changed ? draft.id : null,
          datasets: changed ? previous.datasets.map(item => item.id === draft.id ? { ...item, serverId: saved.id, version: saved.version } : item)
            : previous.datasets.filter(item => item.id !== draft.id) }
      })
      setRevision(value => value + 1)
      return saved.id
    } catch (error) {
      if (started === currentSession.current && error.name !== 'AbortError') setSaveError({ session: started, status: error.status, message: error.message })
      throw error
    } finally {
      if (started === currentSession.current) { setSaving(false); saveRequest.current = null }
    }
  }, [activeDraft, request, session, token, user])
  const legacyCandidates = useMemo(() => user?.role === 'engineer' ? legacyStore().datasets.filter(dataset =>
    dataset.createdBy === user.id && ['ready', 'exported'].includes(dataset.status)
    && !store.mappings[user.id]?.[dataset.id]
  ) : [], [store.mappings, user])
  const importLegacy = useCallback(async () => {
    if (importRequest.current || user?.role !== 'engineer') return
    const started = session
    importRequest.current = true; setImporting(true); setImportResults([])
    try {
      for (const dataset of legacyCandidates) {
        try {
          const saved = await request(signal => importSavedDataset({
            ...content(dataset), client_reference: dataset.id, legacy_owner_id: dataset.createdBy,
            created_at: dataset.createdAt || null, saved_at: dataset.savedAt || null,
            last_export_at: dataset.lastExportAt || null, status: dataset.status
          }, token, signal))
          setStore(previous => ({ ...previous, mappings: { ...previous.mappings,
            [user.id]: { ...previous.mappings[user.id], [dataset.id]: saved.id } } }))
          setImportResults(previous => [...previous, { id: dataset.id, label: (Array.isArray(dataset.queryHistory) && dataset.queryHistory.find(query => typeof query === 'string' && query.trim())) || dataset.id, session: started, success: true }])
          setRevision(value => value + 1)
        } catch (error) {
          if (started !== currentSession.current || error.name === 'AbortError') return
          setImportResults(previous => [...previous, { id: dataset.id, label: (Array.isArray(dataset.queryHistory) && dataset.queryHistory.find(query => typeof query === 'string' && query.trim())) || dataset.id, session: started, success: false, error: error.message }])
        }
      }
    } finally {
      if (started === currentSession.current) { setImporting(false); importRequest.current = null }
    }
  }, [legacyCandidates, request, session, token, user])
  const deleteDataset = useCallback(async (id, version) => {
    if (user?.role !== 'engineer') throw new Error('Only engineers may delete datasets.')
    if (deleteRequest.current) throw new Error('A dataset deletion is already in progress.')
    const started = session
    const operation = request(signal => deleteSavedDataset(id, version, token, signal))
    deleteRequest.current = operation
    setDeletion({ session: started, id })
    try {
      await operation
      setStore(previous => ({ ...previous, datasets: previous.datasets.map(draft => {
        if (draft.serverId !== id || draft.createdBy !== user.id) return draft
        const detached = { ...draft }
        delete detached.serverId
        delete detached.version
        return detached
      }) }))
      setExportTarget(previous => previous?.session === started && previous.dataset.serverId === id ? null : previous)
      setRevision(value => value + 1)
    } finally {
      if (started === currentSession.current) { deleteRequest.current = null; setDeletion(null) }
    }
  }, [request, session, token, user])
  const openExport = useCallback((id) => {
    if (!user) throw new Error('Sign in to export.')
    const draft = activeDraft?.id === id ? activeDraft : null
    if (draft && !draft.items.length) throw new Error('No moments to export.')
    setExportTarget({ dataset: draft || { id, serverId: id }, session })
  }, [activeDraft, session, user])
  const currentTarget = exportTarget?.session === session ? exportTarget : null
  const isSelected = useCallback(id => Boolean(activeDraft?.items.some(item => item.id === id)), [activeDraft])
  return <DatasetContext.Provider value={{
    ready: true, datasets, activeDraft, activeDraftId: activeDraft?.id || null,
    addItem, addItems, removeItem, saveDataset, saving, saveError: saveError?.session === session ? saveError : null, reopenAsDraft, loadSavedDataset,
    openExport, isSelected, deleteDataset, deletingId: deletion?.session === session ? deletion.id : null, revision, legacyCandidates, importLegacy, importing, importResults: importResults.filter(result => result.session === session)
  }}>
    {children}
    {currentTarget && <DatasetExportDialog key={currentTarget.dataset.id} dataset={currentTarget.dataset}
      token={token} onClose={() => setExportTarget(null)}
      onStarted={() => { if (currentTarget.session === currentSession.current) setRevision(value => value + 1) }} />}
  </DatasetContext.Provider>
}
export const useDataset = () => {
  const value = useContext(DatasetContext)
  if (!value) throw new Error('useDataset must be used within a DatasetProvider')
  return value
}
