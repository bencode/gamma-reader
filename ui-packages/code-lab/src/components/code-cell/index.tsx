import { ChevronDown, ChevronRight, Play, Square } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import type { CodeCellProps, CodeLabLanguage } from '../../types'
import { useCodeLabContext } from '../code-lab-provider'
import { CodeEditor } from './code-editor'
import { CodeOutput } from './code-output'
import styles from './style.module.scss'

const languageLabels: Readonly<Record<CodeLabLanguage, string>> = {
  scheme: 'Scheme',
  clojure: 'Clojure',
  python: 'Python',
  typescript: 'TypeScript',
}

const phaseLabels = {
  idle: 'Ready',
  loading: 'Starting',
  running: 'Running',
  succeeded: 'Completed',
  failed: 'Failed',
  stopped: 'Stopped',
} as const

export const CodeCell = ({ cellId }: CodeCellProps) => {
  const { cells, onCellChange, onCellAdvance, currentCellId, onCellFocus, runtime } =
    useCodeLabContext()
  const executions = useSyncExternalStore(
    runtime.subscribe,
    runtime.getSnapshot,
    runtime.getSnapshot,
  )
  const runAllState = useSyncExternalStore(
    runtime.subscribe,
    runtime.getRunAllState,
    runtime.getRunAllState,
  )
  // A cell is numbered by its place among the cells, as the reader and the assistant call it.
  const index = cells.findIndex(item => item.id === cellId)
  const number = index + 1
  const cell = cells[index]
  const defaultCollapsed = Boolean(cell?.collapsed)
  const [collapseSync, setCollapseSync] = useState({
    cellId,
    defaultCollapsed,
    collapsed: defaultCollapsed,
  })
  if (!cell) return null
  const collapsed =
    collapseSync.cellId === cellId && collapseSync.defaultCollapsed === defaultCollapsed
      ? collapseSync.collapsed
      : defaultCollapsed
  if (collapseSync.cellId !== cellId || collapseSync.defaultCollapsed !== defaultCollapsed) {
    setCollapseSync({ cellId, defaultCollapsed, collapsed: defaultCollapsed })
  }

  const currentExecution = executions.get(cellId)
  const execution = currentExecution?.language === cell.language ? currentExecution : undefined
  const executing = execution?.phase === 'loading' || execution?.phase === 'running'
  const languageBusy = [...executions.values()].some(
    other =>
      other.language === cell.language && (other.phase === 'loading' || other.phase === 'running'),
  )
  const batchBusy = runAllState !== null
  const currentBatchIndex = runAllState
    ? cells.findIndex(item => item.id === runAllState.currentCellId)
    : -1
  const queuedInBatch = batchBusy && currentBatchIndex >= 0 && index > currentBatchIndex
  const busy = languageBusy || batchBusy
  const run = () => {
    if (!busy) void runtime.runCell(cell)
  }
  // As in a notebook: run, then go on to the next cell, where the host decides what that is.
  const runAndAdvance = () => {
    run()
    onCellAdvance?.(cellId)
  }
  const label = languageLabels[cell.language]
  const toggleAction = collapsed ? 'Show code' : 'Hide code'
  const statusText = executing
    ? phaseLabels[execution.phase]
    : queuedInBatch
      ? 'Waiting for Run all'
      : languageBusy && !batchBusy
        ? `Waiting for ${label}`
        : phaseLabels[execution?.phase ?? 'idle']

  return (
    <section
      className={styles.cell}
      aria-label={`${label} code cell ${number}`}
      data-current={currentCellId === cellId || undefined}
      data-collapsed={collapsed || undefined}
      onFocus={() => onCellFocus?.(cellId)}
    >
      <header className={styles.header}>
        <div className={styles.identity}>
          <button
            type="button"
            className={styles.toggle}
            aria-expanded={!collapsed}
            aria-label={`#${number} ${label}, ${toggleAction}`}
            title={toggleAction}
            onClick={() => setCollapseSync({ cellId, defaultCollapsed, collapsed: !collapsed })}
          >
            {collapsed ? (
              <ChevronRight size={14} aria-hidden="true" />
            ) : (
              <ChevronDown size={14} aria-hidden="true" />
            )}
            <span className={styles.number}>#{number}</span>
            <span className={styles.language}>{label}</span>
            {collapsed && <span className={styles.toggleHint}>Show code</span>}
          </button>
          <span className={styles.status} aria-live="polite">
            {statusText}
          </span>
        </div>
        <div className={styles.actions}>
          {executing ? (
            <button type="button" className={styles.stop} onClick={() => runtime.stopCell(cellId)}>
              <Square size={12} fill="currentColor" aria-hidden="true" />
              Stop
            </button>
          ) : (
            <button
              type="button"
              className={styles.run}
              disabled={busy}
              title="Run code (⌘/Ctrl+Enter) · Run and go on (Shift+Enter)"
              onClick={run}
            >
              <Play size={13} fill="currentColor" aria-hidden="true" />
              Run
            </button>
          )}
        </div>
      </header>
      {!collapsed && (
        <div className={styles.editor}>
          <CodeEditor
            language={cell.language}
            source={cell.source}
            readOnly={!onCellChange || executing}
            onChange={source => onCellChange?.(cellId, source)}
            onRun={run}
            onRunAndAdvance={runAndAdvance}
          />
        </div>
      )}
      <CodeOutput execution={execution} source={cell.source} />
    </section>
  )
}
