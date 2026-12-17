// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeRequest, RuntimeResponse } from '../../runtime/protocol'
import { CodeLabProvider } from '../code-lab-provider'
import { CodeCell } from './index'

class FakeWorker {
  static instances: FakeWorker[] = []
  onmessage: ((event: MessageEvent<RuntimeResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  readonly requests: RuntimeRequest[] = []

  constructor() {
    FakeWorker.instances.push(this)
  }
  postMessage(request: RuntimeRequest) {
    this.requests.push(request)
    this.onmessage?.(
      new MessageEvent('message', {
        data: {
          type: 'result',
          requestId: request.requestId,
          result: { outputs: [{ kind: 'stdout', text: 'visible output\n' }], error: null },
        },
      }),
    )
  }
  terminate() {}
}

beforeEach(() => {
  FakeWorker.instances = []
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('CodeCell collapsing', () => {
  it('hides the editor by default for collapsed cells, keeps outputs visible, and toggles on click', async () => {
    const { container } = render(
      <CodeLabProvider
        cells={[{ id: 'c1', language: 'python', source: 'print("hello")', collapsed: true }]}
      >
        <CodeCell cellId="c1" />
      </CodeLabProvider>,
    )

    const section = screen.getByRole('region', { name: 'Python code cell 1' })
    expect(section.getAttribute('data-collapsed')).toBe('true')
    expect(container.querySelector('.cm-editor')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(await screen.findByText('visible output')).toBeTruthy()
    expect(container.querySelector('.cm-editor')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '#1 Python, Show code' }))
    expect(section.getAttribute('data-collapsed')).toBeNull()
    expect(container.querySelector('.cm-editor')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '#1 Python, Hide code' }))
    expect(section.getAttribute('data-collapsed')).toBe('true')
    expect(container.querySelector('.cm-editor')).toBeNull()
  })
})
