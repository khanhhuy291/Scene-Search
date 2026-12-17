import React from 'react'
import { LayoutDashboard, Users, Cpu, Database, HardDrive, ChevronLeft, ChevronRight, Activity, Sparkles, Flame, BarChart3 } from 'lucide-react'

const menuItems = [
  ['traces', 'Pipeline traces', Flame], ['eval', 'Evaluation & benchmark', BarChart3],
  ['overview', 'System overview', LayoutDashboard], ['corpus', 'Data health', Activity],
  ['rlhf', 'RLHF & reranker', Sparkles], ['tasks', 'Celery workers', Cpu],
  ['users', 'User management', Users], ['vectordb', 'Vector Qdrant', Database],
  ['storage', 'Object storage', HardDrive]
]

export const Sidebar = ({ activeTab, setActiveTab, isCollapsed, setIsCollapsed }) => (
  <aside className={`w-full lg:sticky lg:top-[var(--sticky-offset)] lg:max-h-[calc(100dvh-var(--sticky-offset))] lg:overflow-y-auto lg:self-start shrink-0 border-b-2 lg:border-b-0 lg:border-r-2 border-black dark:border-stone-700 p-3 font-mono ${isCollapsed ? 'lg:w-20' : 'lg:w-72'}`}>
    <label className="lg:hidden block text-sm font-black uppercase space-y-2">
      <span>Admin console</span>
      <select aria-label="Admin section" value={activeTab} onChange={event => setActiveTab(event.target.value)} className="w-full min-h-11 border-2 border-black dark:border-stone-700 bg-white dark:bg-stone-900 p-2 text-black dark:text-white">
        {menuItems.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
    <div className="hidden lg:block">
      <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b-2 border-black dark:border-stone-700">
        {!isCollapsed && <span className="text-sm font-black uppercase">Admin console</span>}
        <button type="button" className="scene-button scene-button-secondary min-h-11" aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!isCollapsed} onClick={() => setIsCollapsed(!isCollapsed)}>
          {isCollapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
        </button>
      </div>
      <nav aria-label="Admin sections" className="space-y-3">
        {menuItems.map(([id, label, Icon]) => <button key={id} type="button" title={label} aria-label={label} aria-current={activeTab === id ? 'page' : undefined} onClick={() => setActiveTab(id)} className="scene-button scene-button-choice w-full min-h-11 gap-3 !justify-start">
          <Icon size={20} className="shrink-0" />{!isCollapsed && <span className="whitespace-normal text-left">{label}</span>}
        </button>)}
      </nav>
    </div>
  </aside>
)
