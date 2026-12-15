import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Sidebar } from '../components/layout/Sidebar'
import { TraceExplorer } from '../components/admin/TraceExplorer'
import { EvaluationBenchmark } from '../components/admin/EvaluationBenchmark'
import { DashboardOverview } from '../components/admin/DashboardOverview'
import { UserManagementTable } from '../components/admin/UserManagementTable'
import { CeleryTaskInspector } from '../components/admin/CeleryTaskInspector'
import { CorpusHealth } from '../components/admin/CorpusHealth'
import { RLHFFeedbackTable } from '../components/admin/RLHFFeedbackTable'
import { useAuth } from '../context/AuthContext'
import { StatusNotice } from '../components/common/StatusNotice'
import { AdminRequestError } from '../components/admin/AdminRequestError'
import { getAdminTelemetry } from '../api/admin'
import { formatBytes } from '../lib/formatBytes'
import { Shield, Database, HardDrive, RefreshCw } from 'lucide-react'

export const AdminPage = () => {
  const [activeTab, setActiveTab] = useState('traces')
  const [isCollapsed, setIsCollapsed] = useState(false)
  const { token } = useAuth()
  const request = useRef(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [telemetry, setTelemetry] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  const refresh = useCallback(async () => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    try {
      if (!token) throw Object.assign(new Error('Authentication required'), { status: 401 })
      const next = await getAdminTelemetry(token, controller.signal)
      if (controller.signal.aborted) return
      setTelemetry(next)
      setError(null)
    } catch (err) {
      if (!controller.signal.aborted) setError(err)
    } finally {
      if (request.current === controller && !controller.signal.aborted) setLoading(false)
    }
  }, [token])

  useEffect(() => {
    setTelemetry(null)
    setError(null)
    refresh()
    return () => request.current?.abort()
  }, [refresh])

  const usesTelemetry = ['overview', 'corpus', 'tasks', 'vectordb', 'storage'].includes(activeTab)
  const canShowTelemetry = usesTelemetry && Boolean(telemetry)
  const sync = () => usesTelemetry ? refresh() : setRefreshKey(value => value + 1)

  const qdrant = telemetry?.qdrant
  const storage = telemetry?.storage
  const storageBuckets = storage?.buckets || []
  const visibleStorageBuckets = storageBuckets.filter(bucket => bucket.name !== 'scenesearch')
  const storageComplete = storage?.reachable && storageBuckets.length > 0 && storageBuckets.every(bucket => bucket.objects != null && bucket.bytes != null && !bucket.detail)

  return (
    <div className="admin-workspace flex flex-col lg:flex-row min-h-[calc(100dvh-var(--header-height))] bg-[#F7F4EE] dark:bg-[#141210] transition-colors duration-200 font-sans">
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isCollapsed={isCollapsed}
        setIsCollapsed={setIsCollapsed}
      />

      <main className="flex-1 min-w-0 w-full p-3 sm:p-6 lg:p-8 max-w-[1700px] mx-auto pb-24 space-y-6">
        {/* Top Telemetry Sync Bar */}
        <div className="flex flex-wrap gap-4 items-center justify-between pb-4 border-b-2 border-black">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 bg-white dark:bg-stone-900 border border-black font-mono text-[10px] font-black uppercase text-black dark:text-white shadow-[1.5px_1.5px_0px_0px_#000]">
              <Shield className="w-3 h-3 text-orange-700 dark:text-orange-400" />
              <span>ROOT CONSOLE // {activeTab.toUpperCase()}</span>
            </div>
            <h1 className="text-3xl font-black uppercase tracking-tight text-black dark:text-white">
              ADMIN CONTROL CENTER
            </h1>
          </div>

          {activeTab !== 'users' && <button
            type="button"
            onClick={sync}
            disabled={usesTelemetry && loading}
            className="scene-button scene-button-secondary scene-button-sm"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${usesTelemetry && loading ? 'animate-spin' : ''}`} />
            <span>Refresh section</span>
          </button>}
        </div>

        {usesTelemetry && error && <AdminRequestError error={error} onRetry={refresh} stale={Boolean(telemetry)} />}
        {usesTelemetry && !telemetry && !error && <StatusNotice title="Loading telemetry" busy />}

        {activeTab === 'traces' && <TraceExplorer key={token} refreshKey={refreshKey} />}
        {activeTab === 'eval' && <EvaluationBenchmark key={token} refreshKey={refreshKey} />}
        {canShowTelemetry && activeTab === 'corpus' && <CorpusHealth telemetry={telemetry} />}
        {canShowTelemetry && activeTab === 'overview' && (
          <DashboardOverview telemetry={telemetry} onRefresh={refresh} loading={loading} />
        )}
        {activeTab === 'users' && <UserManagementTable />}
        {activeTab === 'rlhf' && <RLHFFeedbackTable key={token} refreshKey={refreshKey} />}
        {canShowTelemetry && activeTab === 'tasks' && (
          <CeleryTaskInspector telemetry={telemetry} onRefresh={refresh} loading={loading} />
        )}

        {canShowTelemetry && activeTab === 'vectordb' && (
          <div className="scene-panel p-4 sm:p-6 space-y-6 font-mono animate-fadeIn min-w-0">
            <div className="flex flex-wrap gap-4 items-center justify-between pb-4 border-b-2 border-black">
              <div className="flex items-center gap-2">
                <Database className="w-5 h-5 text-orange-700 dark:text-orange-400" />
                <h2 className="text-xl font-black uppercase tracking-tight text-black dark:text-white">
                  QDRANT COLLECTION SCHEMA & VECTORS
                </h2>
              </div>
              <span className="text-xs font-bold uppercase text-orange-700 dark:text-orange-400">
                {qdrant?.reachable ? '[STATUS: ONLINE]' : '[STATUS: UNREACHABLE]'}
              </span>
            </div>

            <p className="text-stone-600 dark:text-stone-400 text-xs">
              COLLECTION: <span className="font-bold text-black dark:text-white">{qdrant?.collection || '—'}</span>
              {qdrant?.reachable ? '' : ' · Connection could not be verified'}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs pt-2">
              <div className="p-5 bg-[#F7F4EE] dark:bg-stone-900 border-2 border-black shadow-[3px_3px_0px_0px_#000]">
                <span className="text-stone-600 dark:text-stone-400 uppercase tracking-widest text-[10px] font-black">
                  TOTAL INDEX POINTS
                </span>
                <p className="text-3xl font-black text-black dark:text-white mt-1">
                  {qdrant?.points_count != null ? qdrant.points_count.toLocaleString() : '—'}
                </p>
              </div>

              <div className="p-5 bg-[#F7F4EE] dark:bg-stone-900 border-2 border-black shadow-[3px_3px_0px_0px_#000]">
                <span className="text-stone-600 dark:text-stone-400 uppercase tracking-widest text-[10px] font-black">
                  HNSW M PARAMETER
                </span>
                <p className="text-3xl font-black text-emerald-700 dark:text-emerald-300 mt-1">
                  {qdrant?.hnsw_m != null ? `M=${qdrant.hnsw_m}` : '—'}
                </p>
              </div>

              <div className="p-5 bg-[#F7F4EE] dark:bg-stone-900 border-2 border-black shadow-[3px_3px_0px_0px_#000]">
                <span className="text-stone-600 dark:text-stone-400 uppercase tracking-widest text-[10px] font-black">
                  EF_CONSTRUCT
                </span>
                <p className="text-3xl font-black text-orange-700 dark:text-orange-400 mt-1">
                  {qdrant?.ef_construct ?? '—'}
                </p>
              </div>
            </div>
          </div>
        )}

        {canShowTelemetry && activeTab === 'storage' && (
          <div className="scene-panel p-4 sm:p-6 space-y-6 font-mono animate-fadeIn min-w-0">
            <div className="flex flex-wrap gap-4 items-center justify-between pb-4 border-b-2 border-black">
              <div className="flex items-center gap-2">
                <HardDrive className="w-5 h-5 text-orange-700 dark:text-orange-400" />
                <h2 className="text-xl font-black uppercase tracking-tight text-black dark:text-white">
                  MINIO S3 OBJECT STORAGE
                </h2>
              </div>
              <span className="text-xs font-bold uppercase text-orange-700 dark:text-orange-400">
                {loading ? '[STORAGE: LOADING]' : error ? '[STORAGE: ERROR]' : storageComplete ? '[STORAGE: ACTIVE]' : storage?.reachable ? '[STORAGE: PARTIAL]' : '[STORAGE: UNREACHABLE]'}
              </span>
            </div>

            {storage?.detail && <p role="alert" className="text-xs text-red-700 dark:text-red-300">Storage statistics could not be verified.</p>}
            {!loading && !error && visibleStorageBuckets.length === 0 && <p className="text-xs">No bucket statistics are available.</p>}
            {loading && !storage && <p role="status" className="text-xs">Loading bucket statistics...</p>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs pt-2">
              {visibleStorageBuckets.map(bucket => (
                <div key={bucket.name} className="p-5 bg-[#F7F4EE] dark:bg-stone-900 border-2 border-black shadow-[3px_3px_0px_0px_#000]">
                  <span className="text-stone-600 dark:text-stone-400 uppercase tracking-widest text-[10px] font-black break-all">{bucket.name}</span>
                  <p className="text-xl font-black text-black dark:text-white mt-1">{bucket.objects ?? '—'} objects</p>
                  <p className="text-[11px] text-stone-600 dark:text-stone-400 mt-1">{bucket.bytes != null ? formatBytes(bucket.bytes) : 'Size unavailable'}</p>
                  {bucket.detail ? <p role="alert" className="mt-2 text-red-700 dark:text-red-300 break-words">Bucket statistics could not be verified.</p> :
                    <p className="mt-2 font-bold">{bucket.objects == null || bucket.bytes == null ? 'STATISTICS UNAVAILABLE' : bucket.objects === 0 ? 'CONNECTED · EMPTY' : 'CONNECTED'}</p>}
                </div>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
