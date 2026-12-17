import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCodeLabRuntime } from './code-lab-runtime'
import type { RuntimeRequest, RuntimeResponse } from './runtime/protocol'
import type { CodeLabCell } from './types'

class FakeWorker {
  static instances: FakeWorker[] = []
  onmessage: ((event: MessageEvent<RuntimeResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  readonly requests: RuntimeRequest[] = []
  terminated = false

  constructor() {
    FakeWorker.instances.push(this)
  }
  postMessage(request: RuntimeRequest) {
    this.requests.push(request)
  }
  terminate() {
    this.terminated = true
  }
  complete(text: string) {
    const request = this.requests.at(-1)
    if (!request) throw new Error('The worker has no pending request.')
    this.onmessage?.(
      new MessageEvent('message', {
        data: {
          type: 'result',
          requestId: request.requestId,
          result: { outputs: [{ kind: 'text', text }], error: null },
        },
      }),
    )
  }
  fail(error: string) {
    const request = this.requests.at(-1)
    if (!request) throw new Error('The worker has no pending request.')
    this.onmessage?.(
      new MessageEvent('message', {
        data: {
          type: 'result',
          requestId: request.requestId,
          result: { outputs: [], error },
        },
      }),
    )
  }
}

const python: CodeLabCell = { id: 'python', language: 'python', source: '21 * 2' }
const scheme: CodeLabCell = { id: 'scheme', language: 'scheme', source: '(+ 40 2)' }
const workerAt = (index: number) => {
  const worker = FakeWorker.instances[index]
  if (!worker) throw new Error(`Worker ${index} was not created.`)
  return worker
}

beforeEach(() => {
  FakeWorker.instances = []
  vi.stubGlobal('Worker', FakeWorker)
})
afterEach(() => vi.unstubAllGlobals())

describe('Code Lab execution', () => {
  it('starts workers only on demand, shares a language, and keeps the executed source', async () => {
    const runtime = createCodeLabRuntime()
    runtime.synchronizeMembership([python, scheme])
    expect(FakeWorker.instances).toHaveLength(0)
    const run = runtime.runCell(python)
    expect(await runtime.runCell({ ...python, id: 'another' })).toBe(false)
    expect(workerAt(0).requests).toHaveLength(1)
    const parallel = runtime.runCell(scheme)
    expect(FakeWorker.instances).toHaveLength(2)
    runtime.synchronizeMembership([{ ...python, source: '100' }, scheme])
    expect(runtime.getSnapshot().get(python.id)?.source).toBe(python.source)
    workerAt(0).complete('42')
    workerAt(1).complete('42')
    await Promise.all([run, parallel])
    const stable = runtime.getSnapshot()
    runtime.synchronizeMembership([{ ...python }, { ...scheme }])
    expect(runtime.getSnapshot()).toBe(stable)
    const next = runtime.runCell({ ...python, id: 'another', source: '43' })
    expect(FakeWorker.instances).toHaveLength(2)
    expect(workerAt(0).requests).toHaveLength(2)
    workerAt(0).complete('43')
    expect(await next).toBe(true)
    runtime.dispose()
  })

  it('does not let a stopped run clear an immediate replacement run of the same cell', async () => {
    const runtime = createCodeLabRuntime()
    const first = runtime.runCell(python)
    runtime.stopCell(python.id)
    const replacement = runtime.runCell({ ...python, source: '99' })
    await first
    expect(workerAt(0).terminated).toBe(true)
    workerAt(0).complete('stale')
    expect(runtime.getSnapshot().get(python.id)?.phase).toBe('loading')
    workerAt(1).complete('99')
    await replacement
    expect(runtime.getSnapshot().get(python.id)?.result?.outputs).toEqual([
      { kind: 'text', text: '99' },
    ])
    expect(runtime.getSnapshot().get(python.id)?.source).toBe('99')
    runtime.dispose()
  })

  it('cleans removed or retyped cells without terminating unrelated work', async () => {
    const runtime = createCodeLabRuntime()
    const first = runtime.runCell(python)
    const parallel = runtime.runCell(scheme)
    runtime.synchronizeMembership([scheme])
    await first
    expect(runtime.getSnapshot().has(python.id)).toBe(false)
    expect(workerAt(0).terminated).toBe(true)
    expect(workerAt(1).terminated).toBe(false)
    workerAt(0).complete('stale')
    expect(runtime.getSnapshot().has(python.id)).toBe(false)
    runtime.synchronizeMembership([{ ...scheme, language: 'typescript' }])
    await parallel
    expect(workerAt(1).terminated).toBe(true)
    expect(runtime.getSnapshot().size).toBe(0)
    const added = runtime.runCell(python)
    workerAt(2).complete('42')
    await added
    expect(runtime.getSnapshot().get(python.id)?.phase).toBe('succeeded')
    runtime.dispose()
  })

  it('isolates runtimes and releases workers while remaining usable after effect reconnection', async () => {
    const first = createCodeLabRuntime()
    const second = createCodeLabRuntime()
    const firstRun = first.runCell(python)
    const secondRun = second.runCell(python)
    first.dispose()
    await firstRun
    expect(workerAt(0).terminated).toBe(true)
    expect(workerAt(1).terminated).toBe(false)
    workerAt(1).complete('42')
    await secondRun
    const reconnected = first.runCell(python)
    workerAt(2).complete('43')
    await reconnected
    expect(first.getSnapshot().get(python.id)?.result).not.toEqual(
      second.getSnapshot().get(python.id)?.result,
    )
    first.dispose()
    second.dispose()
  })

  it('runs all cells sequentially and tracks progress until completion', async () => {
    const runtime = createCodeLabRuntime()
    const cells: CodeLabCell[] = [
      { id: 'c1', language: 'python', source: 'x = 1' },
      { id: 'c2', language: 'python', source: 'x + 1' },
      { id: 'c3', language: 'scheme', source: '(+ 1 2)' },
    ]
    const batch = runtime.runAll(cells)
    expect(runtime.getRunAllState()).toEqual({ total: 3, completed: 0, currentCellId: 'c1' })
    expect(await runtime.runAll(cells)).toBe(false)

    workerAt(0).complete('1')
    await Promise.resolve()
    await Promise.resolve()
    expect(runtime.getRunAllState()).toEqual({ total: 3, completed: 1, currentCellId: 'c2' })

    workerAt(0).complete('2')
    await Promise.resolve()
    await Promise.resolve()
    expect(runtime.getRunAllState()).toEqual({ total: 3, completed: 2, currentCellId: 'c3' })

    workerAt(1).complete('3')
    expect(await batch).toBe(true)
    expect(runtime.getRunAllState()).toBeNull()
    expect(runtime.getSnapshot().get('c3')?.phase).toBe('succeeded')
    runtime.dispose()
  })

  it('stops runAll immediately when a cell fails or stopAll is called', async () => {
    const runtime = createCodeLabRuntime()
    const cells: CodeLabCell[] = [
      { id: 'c1', language: 'python', source: '1 / 0' },
      { id: 'c2', language: 'python', source: '2 + 2' },
    ]
    const failing = runtime.runAll(cells)
    workerAt(0).fail('ZeroDivisionError')
    expect(await failing).toBe(true)
    expect(runtime.getRunAllState()).toBeNull()
    expect(runtime.getSnapshot().get('c1')?.phase).toBe('failed')
    expect(runtime.getSnapshot().has('c2')).toBe(false)

    const stopping = runtime.runAll(cells)
    expect(runtime.getRunAllState()?.currentCellId).toBe('c1')
    runtime.stopAll()
    expect(await stopping).toBe(true)
    expect(runtime.getRunAllState()).toBeNull()
    expect(runtime.getSnapshot().get('c1')?.phase).toBe('stopped')
    expect(runtime.getSnapshot().has('c2')).toBe(false)
    runtime.dispose()
  })

  it('uses latest synchronized cell definitions, blocks concurrent runCell, and cancels cleanly on removal or dispose', async () => {
    const runtime = createCodeLabRuntime()
    const cells: CodeLabCell[] = [
      { id: 'c1', language: 'python', source: 'x = 1' },
      { id: 'c2', language: 'python', source: 'x + 1' },
      { id: 'c3', language: 'scheme', source: '(+ 1 2)' },
    ]
    runtime.synchronizeMembership(cells)
    const batch = runtime.runAll(cells)

    // Concurrent runCell in another language is blocked while runAll is active.
    expect(await runtime.runCell(cells[2] as CodeLabCell)).toBe(false)

    // Edit c2 and delete c3 while c1 is still running.
    runtime.synchronizeMembership([
      cells[0] as CodeLabCell,
      { id: 'c2', language: 'python', source: 'x + 99' },
    ])
    workerAt(0).complete('1')
    await Promise.resolve()
    await Promise.resolve()
    expect(workerAt(0).requests.at(-1)?.source).toBe('x + 99')
    workerAt(0).complete('100')
    expect(await batch).toBe(true)
    expect(runtime.getSnapshot().get('c2')?.source).toBe('x + 99')
    expect(runtime.getSnapshot().has('c3')).toBe(false)

    // Removing the currently running cell during runAll cancels the batch immediately.
    const second = runtime.runAll([
      { id: 'c1', language: 'python', source: 'x = 1' },
      { id: 'c2', language: 'python', source: 'x + 99' },
    ])
    runtime.synchronizeMembership([{ id: 'c2', language: 'python', source: 'x + 99' }])
    expect(runtime.getRunAllState()).toBeNull()
    expect(await second).toBe(true)
    expect(runtime.getSnapshot().has('c1')).toBe(false)

    // Disposing mid-runAll clears batch state and remains reusable with new cells afterwards.
    const third = runtime.runAll([{ id: 'c2', language: 'python', source: 'x + 99' }])
    runtime.dispose()
    expect(runtime.getRunAllState()).toBeNull()
    expect(await third).toBe(true)
    const afterReconnect = runtime.runAll([{ id: 'c-new', language: 'python', source: '7' }])
    expect(runtime.getRunAllState()).toEqual({ total: 1, completed: 0, currentCellId: 'c-new' })
    workerAt(2).complete('7')
    expect(await afterReconnect).toBe(true)
    expect(runtime.getSnapshot().get('c-new')?.phase).toBe('succeeded')

    // Deleting a middle queued cell adjusts total accurately, and cell-level stopCell cancels runAll.
    const fourth = runtime.runAll([
      { id: 'd1', language: 'python', source: '1' },
      { id: 'd2', language: 'python', source: '2' },
      { id: 'd3', language: 'python', source: '3' },
    ])
    runtime.synchronizeMembership([
      { id: 'd1', language: 'python', source: '1' },
      { id: 'd3', language: 'python', source: '3' },
    ])
    workerAt(2).complete('1')
    await Promise.resolve()
    await Promise.resolve()
    expect(runtime.getRunAllState()).toEqual({ total: 2, completed: 1, currentCellId: 'd3' })
    runtime.stopCell('d3')
    expect(runtime.getRunAllState()).toBeNull()
    expect(await fourth).toBe(true)
    expect(runtime.getSnapshot().get('d3')?.phase).toBe('stopped')
    runtime.dispose()
  })
})
