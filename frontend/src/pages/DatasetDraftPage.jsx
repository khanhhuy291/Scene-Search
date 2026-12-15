import React from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AlertTriangle, Clock, Save, Trash2, FolderKanban, Film, Play, ImageOff, Info, Loader2 } from 'lucide-react'
import { useDataset } from '../context/DatasetContext'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { useLanguage } from '../context/LanguageContext'
import { SceneCard } from '../components/search/SceneCard'
import { formatTimestamp, sceneAttributes } from '../lib/searchApi'
import { sceneDistributions } from '../lib/sceneDistribution'

const PANEL_CLASS = 'bg-white dark:bg-[#1A1815] border-2 border-black dark:border-[#2E2A25] shadow-[4px_4px_0px_0px_#000] dark:shadow-[4px_4px_0px_0px_#FF5500]'

const saveFeedback = (error, text) => {
  const title = text('Không thể lưu dataset', 'Unable to save dataset')
  const preserved = text('Bản nháp vẫn được giữ.', 'Your draft is preserved.')
  switch (error.status) {
    case 401:
      return { title, message: `${preserved} ${text('Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại rồi lưu.', 'Your session expired. Sign in again before saving.')}` }
    case 403:
      return { title, message: `${preserved} ${text('Bạn không có quyền lưu dataset này. Hãy kiểm tra tài khoản đang dùng.', 'You do not have permission to save this dataset. Check the account you are using.')}` }
    case 409:
      return { title: text('Dataset đã thay đổi', 'Dataset changed'), message: `${preserved} ${text('Dataset đã được cập nhật hoặc mã tham chiếu đã được sử dụng. Hãy xem dữ liệu đã lưu mới nhất trước khi tiếp tục.', 'The dataset was updated or its reference was already used. Review the latest saved data before continuing.')}` }
    case 400:
    case 422:
      return { title, message: `${preserved} ${text('Một số phân cảnh không còn hợp lệ. Hãy kiểm tra lại lựa chọn trước khi thử lưu.', 'Some selected moments are no longer valid. Review your selection before saving again.')}` }
    default:
      return { title, message: `${preserved} ${error.status == null
        ? text('Không kết nối được máy chủ. Hãy kiểm tra kết nối rồi thử lại.', 'Could not connect to the server. Check your connection and retry.')
        : text('Máy chủ chưa thể hoàn tất yêu cầu. Hãy thử lại sau.', 'The server could not complete the request. Please retry later.')}` }
  }
}

const BalanceChart = ({ items, text }) => {
  const distributions = React.useMemo(() => sceneDistributions(items), [items])
  if (!items.length) {
    return <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
      {text('Phân bố sẽ xuất hiện khi bạn giữ phân cảnh từ Search.', 'Distribution appears after you keep moments from Search.')}
    </p>
  }
  const groups = [
    ['timeOfDay', text('Thời điểm', 'Time of day')],
    ['weather', text('Thời tiết', 'Weather')],
    ['sceneType', text('Loại cảnh', 'Scene type')]
  ]
  return <div className="space-y-4 font-mono">
    {groups.map(([key, title]) => <section key={key} aria-label={title} className="space-y-2">
      <h3 className="text-[10px] font-bold uppercase text-stone-600 dark:text-stone-400">{title}</h3>
      {distributions[key].map(({ name, count, pct }) => {
        const label = name === 'unknown' ? text('Chưa rõ', 'Unknown') : name
        return <div key={name} className="grid grid-cols-[minmax(0,5rem)_minmax(0,1fr)_auto] gap-2 items-center text-[11px]">
          <span title={label} className="truncate uppercase text-stone-700 dark:text-stone-300">{label}</span>
          <div role="meter" aria-label={`${title}: ${label}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
            aria-valuetext={`${count}/${items.length} (${pct}%)`} className="h-2 bg-stone-200 dark:bg-stone-800 overflow-hidden">
            <div className="h-full bg-[#FF5500]" style={{ width: `${pct}%` }} />
          </div>
          <span className="tabular-nums font-bold text-black dark:text-white">{count} · {pct}%</span>
        </div>
      })}
    </section>)}
  </div>
}

const DraftMoment = ({ item, text, saving, onRemove }) => {
  const [failedThumbnail, setFailedThumbnail] = React.useState(null)
  const description = item.description || item.caption || text('Phân cảnh chưa có mô tả', 'Moment without a description')
  const video = item.videoName || item.videoId || text('Video chưa xác định', 'Unknown video')
  const timestamp = item.timestamp || (Number.isFinite(item.startSeconds)
    ? formatTimestamp(item.startSeconds, item.endSeconds)
    : text('Chưa rõ thời gian', 'Unknown time'))
  const attributes = sceneAttributes(item)
  const metadata = [attributes.timeOfDay, attributes.weather, attributes.sceneType].filter(Boolean).join(' · ')
  const query = item.query || item.sourceQuery || text('Chưa ghi nhận truy vấn', 'No query recorded')
  const removeLabel = `${text('Xóa khỏi bản nháp', 'Remove from draft')}: ${description}`

  return <div className={`${PANEL_CLASS} p-4 flex items-start sm:items-center justify-between gap-3 sm:gap-4 hover:shadow-[6px_6px_0px_0px_#FF5500] transition-shadow`}>
    <SceneCard
      selectionDisabled={saving}
      scene={{ ...item, description: item.description || item.caption || '', previewUrl: item.previewUrl || item.videoUrl || null, keyframesMatched: 1 }}
      renderTrigger={open => <button type="button" onClick={open}
        aria-label={`${text('Xem lại phân cảnh', 'Review moment')}: ${description}`}
        className="group flex flex-1 items-start sm:items-center gap-3 sm:gap-4 min-w-0 text-left cursor-pointer">
        <div className="w-16 h-12 sm:w-24 sm:h-16 bg-stone-900 border border-black shrink-0 overflow-hidden relative">
          {item.thumbnail && failedThumbnail !== item.thumbnail
            ? <img src={item.thumbnail} alt="" loading="lazy" onError={() => setFailedThumbnail(item.thumbnail)} className="w-full h-full object-cover" />
            : <div className="w-full h-full flex items-center justify-center text-stone-400" title={text('Không có ảnh xem trước', 'No preview available')}>
              <ImageOff aria-hidden="true" className="w-5 h-5" />
            </div>}
          <span className="absolute inset-0 flex items-center justify-center bg-black/40 text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity">
            <Play aria-hidden="true" className="w-4 h-4 fill-current" />
          </span>
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <p title={description} className="text-xs font-sans font-medium text-stone-800 dark:text-stone-200 line-clamp-2 break-words">{description}</p>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
            <span title={video} className="min-w-0 max-w-full truncate text-stone-600 dark:text-stone-400">{video}</span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-black text-white border border-white/40 font-bold whitespace-nowrap">
              <Clock aria-hidden="true" className="w-2.5 h-2.5 text-[#FF5500]" />{timestamp}
            </span>
          </div>
          {metadata && <p className="font-mono text-[10px] uppercase text-stone-600 dark:text-stone-400 break-words">{metadata}</p>}
          <p className="font-mono text-[10px] text-stone-600 dark:text-stone-400 [overflow-wrap:anywhere]">
            {text('Truy vấn', 'Query')}: “{query}”
          </p>
        </div>
      </button>}
    />
    <button type="button" onClick={() => onRemove(item.id)} disabled={saving}
      className="scene-button scene-button-danger shrink-0 p-1.5" title={removeLabel} aria-label={removeLabel}>
      <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
    </button>
  </div>
}

export const DatasetDraftPage = () => {
  const { activeDraft, removeItem, saveDataset, saving, saveError } = useDataset()
  const { logout } = useAuth()
  const { addToast } = useToast()
  const { isVietnamese } = useLanguage()
  const text = (vi, en) => isVietnamese ? vi : en
  const navigate = useNavigate()
  const draft = activeDraft || { items: [], queryHistory: [] }
  const videoIds = draft.items.map(item => item.videoId).filter(Boolean)
  const uniqueVideos = new Set(videoIds).size
  const hasDupVideos = videoIds.length !== uniqueVideos
  const feedback = saveError ? saveFeedback(saveError, text) : null

  const handleSignIn = async () => {
    await logout()
    navigate('/auth?mode=login')
  }

  const handleSave = async () => {
    try {
      await saveDataset()
      navigate('/datasets')
      addToast(text('Đã lưu dataset.', 'Dataset saved.'), 'success')
    } catch (error) {
      if (error.name !== 'AbortError') addToast(saveFeedback(error, text).title, 'error')
    }
  }

  return <div className="dataset-draft-workspace max-w-[1700px] mx-auto px-4 sm:px-8 py-6 space-y-6 animate-fadeIn pb-32 font-sans">
    <div className="border-b-2 border-black dark:border-[#2E2A25] pb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div className="space-y-3 min-w-0">
        <div className="inline-flex items-center gap-2 px-2.5 py-1 bg-white dark:bg-[#1A1815] border-2 border-black dark:border-[#2E2A25] font-mono text-[10px] font-black uppercase text-black dark:text-white shadow-[2px_2px_0px_0px_#000]">
          <FolderKanban aria-hidden="true" className="w-3 h-3 text-[#FF5500] shrink-0" />
          <span>{text('Không gian kỹ sư // Biên tập dataset', 'Engineer workspace // Dataset curation')}</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-black text-black dark:text-white uppercase tracking-tight leading-tight">
          {text('Bản nháp dataset', 'Dataset draft')}
        </h1>
        <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
          {text('Thu thập các phân cảnh từ nhiều phiên tìm kiếm. Lưu dataset để xem lại và tải gói ZIP.', 'Collect moments across searches. Save the dataset to review it and download a ZIP.')}
        </p>
      </div>
      <button type="button" onClick={handleSave} disabled={saving || draft.items.length === 0} aria-busy={saving}
        className="scene-button scene-button-primary self-start md:self-center shrink-0">
        {saving ? <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" /> : <Save aria-hidden="true" className="w-3.5 h-3.5" />}
        <span role="status">{saving ? text('Đang lưu…', 'Saving…') : text('Lưu dataset', 'Save dataset')}</span>
      </button>
    </div>

    {feedback && <div role="alert" className="p-5 bg-red-100 dark:bg-red-950/50 border-2 border-red-600 shadow-[4px_4px_0px_0px_#000] space-y-3">
      <div className="flex items-start gap-2 text-red-900 dark:text-red-300">
        <AlertTriangle aria-hidden="true" className="w-4 h-4 shrink-0 mt-0.5" />
        <div className="min-w-0 space-y-1">
          <h2 className="font-mono text-xs font-black uppercase">{feedback.title}</h2>
          <p className="text-xs leading-relaxed text-red-700 dark:text-red-300">{feedback.message}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {saveError.status === 401
          ? <button type="button" onClick={handleSignIn} className="scene-button scene-button-sm scene-button-secondary">{text('Đăng nhập lại', 'Sign in again')}</button>
          : <Link to={draft.serverId ? `/datasets/${encodeURIComponent(draft.serverId)}` : '/datasets'} className="scene-button scene-button-sm scene-button-secondary">{text('Xem dữ liệu đã lưu', 'View saved data')}</Link>}
        {![401, 403, 409].includes(saveError.status) && <button type="button" onClick={handleSave} disabled={saving || draft.items.length === 0}
          className="scene-button scene-button-sm scene-button-primary">{text('Thử lưu lại', 'Retry save')}</button>}
      </div>
    </div>}

    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-start">
      <main className="lg:col-span-8 space-y-4 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs pb-2 border-b-2 border-black dark:border-[#2E2A25]">
          <h2 className="font-black uppercase text-black dark:text-white">{text('Phân cảnh đã chọn', 'Selected moments')} ({draft.items.length})</h2>
          <span className="text-stone-600 dark:text-stone-400 uppercase">{uniqueVideos} {text('video duy nhất', 'unique videos')}</span>
        </div>
        {draft.items.length === 0
          ? <div className={`${PANEL_CLASS} p-6 sm:p-10 text-center space-y-3`}>
            <Film aria-hidden="true" className="w-8 h-8 text-[#FF5500] mx-auto" />
            <h3 className="font-mono text-sm font-black uppercase text-black dark:text-white">{text('Chưa có phân cảnh trong bản nháp', 'No moments in this draft')}</h3>
            <p className="text-xs text-stone-600 dark:text-stone-400 max-w-md mx-auto leading-relaxed">
              {text('Tìm phân cảnh trên trang Search rồi bấm ADD TO DRAFT trên thẻ video để thêm vào bản nháp.', 'Find moments on Search, then click ADD TO DRAFT on a video card to add them to your draft.')}
            </p>
            <Link to="/search" className="scene-button scene-button-primary">{text('Đến trang Search', 'Go to Search')}</Link>
          </div>
          : <div className="space-y-3">{draft.items.map(item => <DraftMoment key={item.id} item={item} text={text} saving={saving} onRemove={removeItem} />)}</div>}
      </main>

      <aside className="lg:col-span-4 space-y-6 min-w-0">
        <div className={`${PANEL_CLASS} p-4 sm:p-5 space-y-4`}>
          <h2 className="font-mono text-xs font-black uppercase text-black dark:text-white pb-3 border-b-2 border-black dark:border-[#2E2A25]">
            {text('Phân bố phân cảnh', 'Slice balance')}
          </h2>
          <BalanceChart items={draft.items} text={text} />
          {hasDupVideos && <div className="p-3 bg-stone-100 dark:bg-stone-800 border border-stone-300 dark:border-stone-600 text-xs text-stone-700 dark:text-stone-300 flex items-start gap-2 leading-relaxed">
            <Info aria-hidden="true" className="w-4 h-4 text-[#FF5500] shrink-0 mt-0.5" />
            <p>{text('Có nhiều phân cảnh từ cùng một video. Khi xuất video đầy đủ, mỗi video chỉ được kèm một lần; metadata của từng phân cảnh vẫn được giữ.', 'Several moments come from the same video. Full video exports include each video once and preserve metadata for every moment.')}</p>
          </div>}
        </div>
        <div className={`${PANEL_CLASS} p-4 sm:p-5 space-y-3`}>
          <h2 className="font-mono text-xs font-black uppercase text-black dark:text-white pb-3 border-b-2 border-black dark:border-[#2E2A25]">
            {text('Lịch sử truy vấn', 'Query provenance history')}
          </h2>
          {draft.queryHistory?.length
            ? <ol className="space-y-2 font-mono">{draft.queryHistory.map((query, index) => <li key={`${index}-${query}`}
              className="p-2 bg-[#F7F4EE] dark:bg-stone-800 border border-black/20 dark:border-stone-700 text-xs text-black dark:text-white [overflow-wrap:anywhere]">
              #{index + 1}: “{query}”
            </li>)}</ol>
            : <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">{text('Các truy vấn đóng góp vào bản nháp sẽ xuất hiện ở đây.', 'Queries contributing to this draft will appear here.')}</p>}
        </div>
      </aside>
    </div>
  </div>
}
