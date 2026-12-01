import { BarChart3, Calculator, FileSpreadsheet } from 'lucide-react'
import type { WorkspaceTab as WorkspaceTabType } from '../../store'

export function WorkspaceTabs({ activeTab, onSelect }: {
  activeTab: WorkspaceTabType
  onSelect: (tab: WorkspaceTabType) => void
}) {
  return (
    <nav className="workspace-tabs" aria-label="Workspace views">
      <button className={activeTab === 'chart' ? 'active' : ''} onClick={() => onSelect('chart')}>
        <BarChart3 size={15} /> Chart
      </button>
      <button className={activeTab === 'spreadsheet' ? 'active' : ''} onClick={() => onSelect('spreadsheet')}>
        <FileSpreadsheet size={15} /> Spreadsheet
      </button>
      <button className={activeTab === 'analysis' ? 'active' : ''} onClick={() => onSelect('analysis')}>
        <Calculator size={15} /> Statistical Analysis
      </button>
    </nav>
  )
}
