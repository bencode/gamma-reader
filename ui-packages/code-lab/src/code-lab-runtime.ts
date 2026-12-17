import { LanguageRuntimeClient, RuntimeStoppedError } from './runtime/client'
import type {
  CodeLabCell,
  CodeLabCellPhase,
  CodeLabExecutionResult,
  CodeLabLanguage,
} from './types'

export type CellExecution = Readonly<{
  language: CodeLabLanguage
  source: string
  phase: Exclude<CodeLabCellPhase, 'idle'>
  progress: string | null
  result: CodeLabExecutionResult | null
}>

export type RunAllState = Readonly<{
  total: number
  completed: number
  currentCellId: string
}> | null

type RunningTask = { cellId: string }
type ActiveBatch = {
  cancelled: boolean
  remaining: CodeLabCell[]
}
type Snapshot = ReadonlyMap<string, CellExecution>

export const createCodeLabRuntime = () => {
  let snapshot: Snapshot = new Map()
  let runAllState: RunAllState = null
  let activeBatch: ActiveBatch | null = null
  const listeners = new Set<() => void>()
  const clients = new Map<CodeLabLanguage, LanguageRuntimeClient>()
  const running = new Map<CodeLabLanguage, RunningTask>()

  const notify = () => {
    listeners.forEach(listener => {
      listener()
    })
  }
  const publish = (next: Snapshot) => {
    snapshot = next
    notify()
  }
  const cancelBatch = (): boolean => {
    const hadBatch = activeBatch !== null || runAllState !== null
    if (activeBatch) {
      activeBatch.cancelled = true
      activeBatch = null
    }
    runAllState = null
    return hadBatch
  }
  const update = (id: string, change: (execution: CellExecution) => CellExecution) => {
    const execution = snapshot.get(id)
    if (execution) publish(new Map(snapshot).set(id, change(execution)))
  }
  const stopLanguage = (language: CodeLabLanguage) => {
    running.delete(language)
    clients.get(language)?.stop()
  }

  const executeCell = async (
    { id, language, source }: CodeLabCell,
    onBeforeSettle?: (phase: 'succeeded' | 'failed') => void,
  ): Promise<boolean> => {
    if (running.has(language)) return false
    const task: RunningTask = { cellId: id }
    running.set(language, task)
    publish(
      new Map(snapshot).set(id, {
        language,
        source,
        phase: 'loading',
        progress: `Starting ${language}…`,
        result: null,
      }),
    )

    try {
      let client = clients.get(language)
      if (!client) {
        client = new LanguageRuntimeClient(language)
        clients.set(language, client)
      }
      const result = await client.run(source, (progress, phase) => {
        if (running.get(language) !== task) return
        update(id, execution => ({ ...execution, phase, progress }))
      })
      if (running.get(language) !== task) return true
      running.delete(language)
      const nextPhase = result.error ? 'failed' : 'succeeded'
      onBeforeSettle?.(nextPhase)
      update(id, execution => ({
        ...execution,
        phase: nextPhase,
        progress: null,
        result,
      }))
    } catch (error) {
      if (error instanceof RuntimeStoppedError) return true
      console.error(`Unable to run ${language} cell`, error)
      if (running.get(language) !== task) return true
      running.delete(language)
      onBeforeSettle?.('failed')
      update(id, execution => ({
        ...execution,
        phase: 'failed',
        progress: null,
        result: { outputs: [], error: error instanceof Error ? error.message : String(error) },
      }))
    }
    return true
  }

  const stopCell = (id: string) => {
    const execution = snapshot.get(id)
    if (!execution || running.get(execution.language)?.cellId !== id) return
    if (activeBatch && runAllState?.currentCellId === id) cancelBatch()
    stopLanguage(execution.language)
    update(id, current => ({ ...current, phase: 'stopped', progress: null }))
  }

  return {
    getSnapshot: () => snapshot,
    getRunAllState: () => runAllState,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    synchronizeMembership: (cells: readonly CodeLabCell[]) => {
      const byId = new Map(cells.map(cell => [cell.id, cell]))
      if (activeBatch) {
        // Keep queued cells fresh with latest source/language and drop cells deleted mid-batch.
        activeBatch.remaining = activeBatch.remaining.flatMap(cell => {
          const latest = byId.get(cell.id)
          return latest ? [latest] : []
        })
      }
      const removed = [...snapshot].filter(
        ([id, execution]) => byId.get(id)?.language !== execution.language,
      )
      if (!removed.length) return
      const next = new Map(snapshot)
      removed.forEach(([id, execution]) => {
        if (activeBatch && runAllState?.currentCellId === id) cancelBatch()
        if (running.get(execution.language)?.cellId === id) stopLanguage(execution.language)
        next.delete(id)
      })
      publish(next)
    },

    // Resolves false when a batch is active or the cell's language is busy.
    runCell: async (cell: CodeLabCell): Promise<boolean> => {
      if (activeBatch !== null) return false
      return executeCell(cell)
    },

    // Runs cells in document order, picking up edits to queued cells and stopping immediately
    // if any cell fails, is stopped, or is removed while running.
    runAll: async (cells: readonly CodeLabCell[]): Promise<boolean> => {
      if (cells.length === 0 || running.size > 0 || activeBatch !== null) return false
      const batch: ActiveBatch = { cancelled: false, remaining: [...cells] }
      activeBatch = batch
      let completed = 0

      try {
        while (!batch.cancelled && batch.remaining.length > 0) {
          const currentCell = batch.remaining.shift()
          if (!currentCell) break
          const total = completed + 1 + batch.remaining.length
          runAllState = { total, completed, currentCellId: currentCell.id }
          const started = await executeCell(currentCell, phase => {
            if (activeBatch === batch && (phase !== 'succeeded' || batch.remaining.length === 0)) {
              cancelBatch()
            }
          })
          if (batch.cancelled || !started) break
          if (snapshot.get(currentCell.id)?.phase !== 'succeeded') break
          completed += 1
        }
      } finally {
        if (activeBatch === batch) {
          cancelBatch()
          notify()
        }
      }
      return true
    },

    stopCell,

    stopAll: () => {
      const hadBatch = cancelBatch()
      const runningIds = [...running.values()].map(task => task.cellId)
      if (runningIds.length > 0) {
        runningIds.forEach(id => {
          stopCell(id)
        })
      } else if (hadBatch) {
        notify()
      }
    },

    dispose: () => {
      const hadBatch = cancelBatch()
      const stopped = new Map(snapshot)
      running.forEach(({ cellId }) => {
        const execution = stopped.get(cellId)
        if (execution) stopped.set(cellId, { ...execution, phase: 'stopped', progress: null })
      })
      running.clear()
      clients.forEach(client => {
        client.dispose()
      })
      clients.clear()
      const snapshotChanged = [...stopped].some(([id, execution]) => snapshot.get(id) !== execution)
      if (snapshotChanged) publish(stopped)
      else if (hadBatch) notify()
    },
  }
}

export type CodeLabRuntime = ReturnType<typeof createCodeLabRuntime>
