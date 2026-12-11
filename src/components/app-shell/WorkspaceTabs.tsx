import { Activity, BarChart3, BookOpen, Calculator, Database, FileSpreadsheet, LayoutDashboard, FileText } from 'lucide-react'
import type { WorkspaceTab as WorkspaceTabType } from '../../store'

export function WorkspaceTabs({ activeTab, onSelect }: {
  activeTab: WorkspaceTabType
  onSelect: (tab: WorkspaceTabType) => void
}) {
  return (
    <nav className="workspace-tabs" aria-label="Workspace views">
      <button aria-current={activeTab === 'chart' ? 'page' : undefined} className={activeTab === 'chart' ? 'active' : ''} onClick={() => onSelect('chart')}>
        <BarChart3 size={15} /> Chart
      </button>
      <button aria-current={activeTab === 'spreadsheet' ? 'page' : undefined} className={activeTab === 'spreadsheet' ? 'active' : ''} onClick={() => onSelect('spreadsheet')}>
        <FileSpreadsheet size={15} /> Spreadsheet
      </button>
      <button aria-current={activeTab === 'analysis' ? 'page' : undefined} className={activeTab === 'analysis' ? 'active' : ''} onClick={() => onSelect('analysis')}>
        <Calculator size={15} /> Statistical Analysis
      </button>
      <button aria-current={activeTab === 'sql' ? 'page' : undefined} className={activeTab === 'sql' ? 'active' : ''} onClick={() => onSelect('sql')}>
        <Database size={15} /> SQL
      </button>
      <button aria-current={activeTab === 'dashboard' ? 'page' : undefined} className={activeTab === 'dashboard' ? 'active' : ''} onClick={() => onSelect('dashboard')}>
        <LayoutDashboard size={15} /> Dashboard
      </button>
      <button aria-current={activeTab === 'report' ? 'page' : undefined} className={activeTab === 'report' ? 'active' : ''} onClick={() => onSelect('report')}>
        <FileText size={15} /> Report
      </button>
      <button aria-current={activeTab === 'time-series' ? 'page' : undefined} className={activeTab === 'time-series' ? 'active' : ''} onClick={() => onSelect('time-series')}>
        <Activity size={15} /> Time Series
      </button>
      <button aria-current={activeTab === 'case-study' ? 'page' : undefined} className={activeTab === 'case-study' ? 'active' : ''} onClick={() => onSelect('case-study')}>
        <BookOpen size={15} /> Case Study
      </button>
    </nav>
  )
}
