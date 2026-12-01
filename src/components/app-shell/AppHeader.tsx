import { BarChart3, ClipboardPaste, Download, FolderOpen, Redo2, Settings, Undo2 } from 'lucide-react'
import { useAppStore } from '../../store'

export function AppHeader({ onPaste, onImport, onExport, onUndo, onRedo, canUndo, canRedo }: {
  onPaste: () => void
  onImport: () => void
  onExport: () => void
  onUndo: () => void
  onRedo: () => void
  canUndo: boolean
  canRedo: boolean
}) {
  const dataset = useAppStore((state) => state.dataset)
  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark"><BarChart3 size={18} /></div>
        <strong>ScatterLab</strong>
        <span className="project-name">{dataset?.name ?? 'Untitled project'}</span>
      </div>
      <div className="top-actions">
        <button className="icon-button" title="Undo" onClick={onUndo} disabled={!canUndo}><Undo2 size={16} /></button>
        <button className="icon-button" title="Redo" onClick={onRedo} disabled={!canRedo}><Redo2 size={16} /></button>
        <span className="divider" />
        <button className="button" onClick={onPaste}><ClipboardPaste size={16} /> Paste data</button>
        <button className="button" onClick={onImport}><FolderOpen size={16} /> Import</button>
        <button className="button primary" onClick={onExport} disabled={!dataset}><Download size={16} /> Export</button>
        <button className="icon-button" title="Settings"><Settings size={17} /></button>
      </div>
    </header>
  )
}
