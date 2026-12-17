import { useCodeLabRuntime } from '@gamma-reader/code-lab'
import { Play, Square } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { useLabDocument } from './document-scope'
import styles from './style.module.scss'

export const RunAll = () => {
  const { model } = useLabDocument()
  const runtime = useCodeLabRuntime()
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

  if (model.cells.length === 0) return null

  const anyRunning = [...executions.values()].some(
    execution => execution.phase === 'loading' || execution.phase === 'running',
  )

  if (runAllState) {
    const step = Math.min(runAllState.completed + 1, runAllState.total)
    return (
      <button
        type="button"
        className={`${styles.runAll} ${styles.runAllStop}`}
        aria-label={`Stop running all cells (${step} of ${runAllState.total})`}
        title="Stop running all cells"
        onClick={() => runtime.stopAll()}
      >
        <Square size={11} fill="currentColor" aria-hidden="true" />
        <span>
          Stop ({step}/{runAllState.total})
        </span>
      </button>
    )
  }

  return (
    <button
      type="button"
      className={styles.runAll}
      disabled={anyRunning}
      aria-label="Run all cells"
      title="Run all cells in order"
      onClick={() => {
        void runtime.runAll(model.cells)
      }}
    >
      <Play size={12} fill="currentColor" aria-hidden="true" />
      <span>Run all</span>
    </button>
  )
}
