import { useRef, useState } from 'react'
import { FileSpreadsheet, X } from 'lucide-react'

export function ImportDialog({ open, onClose, onImportText, onImportFile }: {
  open: boolean
  onClose: () => void
  onImportText: (text: string) => void
  onImportFile: (file: File) => Promise<void>
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState('')

  if (!open) return null
  const loadText = () => {
    if (!text.trim()) { setError('Paste a tab-separated or comma-separated spreadsheet range first.'); return }
    try {
      setError('')
      onImportText(text)
      onClose()
    } catch (error) {
      setError(error instanceof Error ? `Could not parse pasted data: ${error.message}` : 'Could not parse pasted data.')
    }
  }
  const loadFile = async (file?: File) => {
    if (!file) return
    try {
      setError('')
      await onImportFile(file)
      onClose()
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Unknown import error'
      setError(`Could not read this file: ${reason}`)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-header"><div><h2>Import data</h2><p>Paste a spreadsheet range or choose a file</p></div><button className="icon-button" onClick={onClose}><X size={16} /></button></div>
        <div className="paste-area">
          <div className="drop-zone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); loadFile(event.dataTransfer.files[0]) }}>
            <FileSpreadsheet size={24} />
            <strong>Drop a CSV or Excel file here</strong>
            <button className="button" onClick={() => fileRef.current?.click()}>Choose file</button>
            <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls" hidden onChange={(event) => loadFile(event.target.files?.[0])} />
          </div>
          <div className="paste-divider"><span>or paste cells</span></div>
          <textarea value={text} onChange={(event) => setText(event.target.value)} placeholder={'Name\tScore\tGroup\nAlice\t72\tExperimental\nBob\t65\tControl'} />
        </div>
        {error && <div className="error-message">{error}</div>}
        <div className="modal-footer"><button className="button" onClick={onClose}>Cancel</button><button className="button primary" onClick={loadText} disabled={!text.trim()}>Create dataset</button></div>
      </div>
    </div>
  )
}
