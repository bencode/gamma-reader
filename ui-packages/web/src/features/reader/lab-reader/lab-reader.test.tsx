import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { EditorView } from 'codemirror'
import { StrictMode, useLayoutEffect, useRef } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoredFileMetadata } from '../../../core/files'
import {
  getStoredFileContent,
  moveStoredFile,
  updateStoredTextFile,
  writeStoredTextFile,
} from '../../../data/file-store'
import type { LocalTools } from '../../assistant/local-tools'
import { useWorkspace, type Workspace } from '../../workspace/use-workspace'
import { useLocalTools, WorkspaceProvider } from '../../workspace/workspace-context'
import { DocumentTabs } from '../document-tabs'
import { parseLabDocument } from './document-model'

class FakeWorker {
  static instances: FakeWorker[] = []
  requests: { requestId: string; source: string }[] = []
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null
  terminated = false
  constructor() {
    FakeWorker.instances.push(this)
  }
  postMessage(request: { requestId: string; source: string }) {
    this.requests.push(request)
  }
  terminate() {
    this.terminated = true
  }
  complete(text: string) {
    const request = this.requests.at(-1)
    if (!request) throw new Error('No running request')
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
}

type Handles = { workspace: Workspace; tools: LocalTools }
const Capture = ({
  workspace,
  onReady,
}: {
  workspace: Workspace
  onReady: (handles: Handles) => void
}) => {
  const tools = useLocalTools()
  useLayoutEffect(() => onReady({ workspace, tools }), [onReady, tools, workspace])
  return null
}
const Harness = ({
  files,
  onReady,
}: {
  files: StoredFileMetadata[]
  onReady: (handles: Handles) => void
}) => {
  const workspace = useWorkspace(files, false)
  const rootRef = useRef<HTMLDivElement>(null)
  return (
    <WorkspaceProvider
      workspace={workspace}
      rootRef={rootRef}
      writeTextFile={writeStoredTextFile}
      moveFile={moveStoredFile}
      updateTextFile={updateStoredTextFile}
    >
      <div ref={rootRef}>
        <Capture workspace={workspace} onReady={onReady} />
        <DocumentTabs workspace={workspace} assistantVisible onOpenAssistant={vi.fn()} />
      </div>
    </WorkspaceProvider>
  )
}

const workerAt = (index: number) => {
  const worker = FakeWorker.instances[index]
  if (!worker) throw new Error('Worker not started')
  return worker
}

beforeEach(() => {
  const matchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
    ...matchMedia(query),
    matches: false,
  }))
  FakeWorker.instances = []
  vi.stubGlobal('Worker', FakeWorker)
  Range.prototype.getClientRects = () => [new DOMRect(0, 0, 100, 20)] as unknown as DOMRectList
})

describe('Lab document integration', () => {
  it('runs a cell with Mod+Enter, and with Shift+Enter goes on to the next cell or a new one', async () => {
    HTMLElement.prototype.scrollIntoView = vi.fn()
    const original =
      '# Lab\n\n```typescript run id=one\n1 + 1\n```\n\n```typescript run id=two\n2 + 2\n```\n'
    const file = await writeStoredTextFile('Keys.lab.md', original)
    let handles: Handles | undefined
    render(
      <MemoryRouter initialEntries={[`/files/${file.id}`]}>
        <Harness
          files={[file]}
          onReady={next => {
            handles = next
          }}
        />
      </MemoryRouter>,
    )
    await screen.findAllByRole('button', { name: 'Run' }, { timeout: 5000 })
    const [first, second] = screen.getAllByRole('region', { name: /^TypeScript code cell \d+$/ })
    if (!first || !second || !handles) throw new Error('Lab not mounted')
    const editorOf = (cell: HTMLElement) => within(cell).getByRole('textbox', { name: 'Code' })

    fireEvent.keyDown(editorOf(first), { key: 'Enter', ctrlKey: true })
    expect(workerAt(0).requests.at(-1)?.source).toBe('1 + 1')
    expect(handles.tools.read_active_source().content).toBe(original)
    await act(async () => workerAt(0).complete('2'))

    fireEvent.keyDown(editorOf(first), { key: 'Enter', shiftKey: true })
    expect(workerAt(0).requests).toHaveLength(2)
    await waitFor(() => expect(second.contains(document.activeElement)).toBe(true))
    await act(async () => workerAt(0).complete('2'))

    fireEvent.keyDown(editorOf(second), { key: 'Enter', shiftKey: true })
    expect(workerAt(0).requests.at(-1)?.source).toBe('2 + 2')
    const cells = await screen.findAllByRole('region', { name: /^TypeScript code cell \d+$/ })
    expect(cells).toHaveLength(3)
    expect(parseLabDocument(handles.tools.read_active_source().content).cells.at(-1)).toMatchObject(
      {
        language: 'typescript',
        source: '',
      },
    )
    await waitFor(() => expect(cells[2]?.contains(document.activeElement)).toBe(true))
  })

  it('numbers cells as the reader sees them, and tells the assistant which cell the reader is in', async () => {
    const original =
      '# Lab\n\n```typescript run id=one\n1 + 1\n```\n\n```typescript run id=two\n2 + 2\n```\n'
    const file = await writeStoredTextFile('Numbers.lab.md', original)
    let handles: Handles | undefined
    render(
      <MemoryRouter initialEntries={[`/files/${file.id}`]}>
        <Harness
          files={[file]}
          onReady={next => {
            handles = next
          }}
        />
      </MemoryRouter>,
    )
    const second = await screen.findByRole(
      'region',
      { name: 'TypeScript code cell 2' },
      { timeout: 5000 },
    )
    const first = screen.getByRole('region', { name: 'TypeScript code cell 1' })
    if (!handles) throw new Error('Workspace not mounted')
    expect(within(first).getByText('#1')).toBeVisible()
    expect(within(second).getByText('#2')).toBeVisible()
    expect(handles.tools.read_active_lab_cells({}).current).toBeNull()

    fireEvent.focus(within(second).getByRole('textbox', { name: 'Code' }))
    await waitFor(() => expect(second).toHaveAttribute('data-current'))
    expect(first).not.toHaveAttribute('data-current')
    const read = handles.tools.read_active_lab_cells({ cells: ['current'] })
    expect(read.current).toBe(2)
    expect(read.cells.map(cell => `${cell.number}:${cell.id}`)).toEqual(['2:two'])
  })

  it('adds an empty cell at the end, focused and ready to run, as an unsaved edit', async () => {
    HTMLElement.prototype.scrollIntoView = vi.fn()
    const original = '# Lab\n\n```scheme run id=first\n(+ 1 2)\n```\n'
    const file = await writeStoredTextFile('Added.lab.md', original)
    let handles: Handles | undefined
    render(
      <MemoryRouter initialEntries={[`/files/${file.id}`]}>
        <Harness
          files={[file]}
          onReady={next => {
            handles = next
          }}
        />
      </MemoryRouter>,
    )
    await screen.findByRole('button', { name: 'Run' }, { timeout: 5000 })
    fireEvent.click(screen.getByRole('button', { name: 'Add a cell' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Python' }))

    const cell = await screen.findByRole('region', { name: /^Python code cell \d+$/ })
    if (!handles) throw new Error('Workspace not mounted')
    const content = handles.tools.read_active_source().content
    const added = parseLabDocument(content).cells.at(-1)
    expect(added).toMatchObject({ language: 'python', source: '' })
    expect(content.startsWith(original)).toBe(true)
    expect(screen.getByRole('img', { name: 'Unsaved changes' })).toBeVisible()
    await waitFor(() => expect(cell.contains(document.activeElement)).toBe(true))
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled()
    expect(await (await getStoredFileContent(file.id))?.text()).toBe(original)
  })

  it('normalizes once in StrictMode, shares edits with Source and agent tools, and saves explicitly', async () => {
    const original = '# Lab\n\n\\[x^2\\]\n\n```typescript run\n1 + 1\n```\n\nKeep this paragraph.'
    const file = await writeStoredTextFile('Example.lab.md', original)
    let handles: Handles | undefined
    render(
      <StrictMode>
        <MemoryRouter initialEntries={[`/files/${file.id}`]}>
          <Harness
            files={[file]}
            onReady={next => {
              handles = next
            }}
          />
        </MemoryRouter>
      </StrictMode>,
    )
    const run = await screen.findByRole('button', { name: 'Run' }, { timeout: 5000 })
    if (!handles) throw new Error('Workspace not mounted')
    const { tools } = handles
    const normalized = tools.read_active_source().content
    const id = parseLabDocument(normalized).cells[0]?.id
    expect(id).toMatch(/^[\w-]{8}$/)
    expect(FakeWorker.instances).toHaveLength(0)
    expect(await (await getStoredFileContent(file.id))?.text()).toBe(original)
    expect(screen.getByRole('img', { name: 'Unsaved changes' })).toBeVisible()
    expect(document.querySelector('.katex')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Source' }))
    const sourceElement = await screen.findByRole('textbox', { name: 'Example.lab.md source' })
    const cell = screen.getByRole('region', { name: /^TypeScript code cell \d+$/ })
    const editor = EditorView.findFromDOM(within(cell).getByRole('textbox', { name: 'Code' }))
    if (!editor) throw new Error('Code editor missing')
    act(() =>
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: '6 * 7' } }),
    )
    expect(tools.read_active_source().content).toBe(normalized.replace('1 + 1', '6 * 7'))
    expect(EditorView.findFromDOM(sourceElement)?.state.doc.toString()).toBe(
      normalized.replace('1 + 1', '6 * 7'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Source' }))
    fireEvent.click(run)
    expect(workerAt(0).requests[0]?.source).toBe('6 * 7')
    await act(async () => workerAt(0).complete('42'))
    expect(within(cell).getByText('42')).toBeVisible()
    const read = tools.read_active_source()
    act(() =>
      tools.edit_active_source({
        fileId: file.id,
        expectedVersion: read.version,
        oldText: '6 * 7',
        newText: '40 + 2',
      }),
    )
    expect(await screen.findByText('Code changed · Run again')).toBeVisible()
    expect(parseLabDocument(tools.read_active_source().content).cells[0]?.id).toBe(id)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () =>
      expect(await (await getStoredFileContent(file.id))?.text()).toBe(
        tools.read_active_source().content,
      ),
    )
    expect(tools.get_reader_state().activeFile?.source?.dirty).toBe(false)
  })

  it('keeps independent environments through tab switches and releases a closed document', async () => {
    const source = '# Lab\n\n```typescript run id=shared\n21 * 2\n```'
    const first = await writeStoredTextFile('First.lab.md', source)
    const second = await writeStoredTextFile('Second.lab.md', source)
    let handles: Handles | undefined
    render(
      <MemoryRouter initialEntries={[`/files/${first.id}`]}>
        <Harness
          files={[first, second]}
          onReady={next => {
            handles = next
          }}
        />
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Run' }))
    if (!handles) throw new Error('Workspace not mounted')
    act(() => handles?.workspace.openDocument(second.id))
    fireEvent.click(await screen.findByRole('button', { name: 'Run' }))
    expect(FakeWorker.instances).toHaveLength(2)
    expect(workerAt(0).terminated).toBe(false)
    await act(async () => workerAt(0).complete('first result'))
    expect(within(screen.getByRole('tabpanel')).queryByText('first result')).toBeNull()
    act(() => handles?.workspace.openDocument(first.id))
    expect(await screen.findByText('first result')).toBeVisible()
    const previous = handles.tools.read_active_source()
    act(() =>
      handles?.tools.edit_active_source({
        fileId: first.id,
        expectedVersion: previous.version,
        oldText: '# Lab',
        newText: '# Moved\n\n```typescript run id=before\n1\n```',
      }),
    )
    expect(screen.getByText('first result')).toBeVisible()
    expect(
      within(
        screen.getAllByRole('region', { name: /^TypeScript code cell \d+$/ })[0] as HTMLElement,
      ).queryByText('first result'),
    ).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(handles?.tools.get_reader_state().activeFile?.source?.dirty).toBe(false),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Close First.lab.md' }))
    await waitFor(() => expect(workerAt(0).terminated).toBe(true))
    expect(workerAt(1).terminated).toBe(false)
    await act(async () => workerAt(1).complete('second result'))
    expect(await screen.findByText('second result')).toBeVisible()
  })

  it('renders diagnostics and static code without running invalid cells or ordinary Markdown', async () => {
    const file = await writeStoredTextFile(
      'Invalid.lab.md',
      '# Lab\n\n```python run id=same\n1\n```\n\n```python run id=same\n2\n```\n\n```ruby run\n3\n```',
    )
    const ordinary = await writeStoredTextFile(
      'Ordinary.md',
      '```typescript run id=ordinary\n21 * 2\n```',
    )
    let handles: Handles | undefined
    render(
      <MemoryRouter initialEntries={[`/files/${file.id}`]}>
        <Harness
          files={[file, ordinary]}
          onReady={next => {
            handles = next
          }}
        />
      </MemoryRouter>,
    )
    expect(await screen.findAllByText(/Duplicate cell id/)).toHaveLength(2)
    expect(screen.getByText(/Supported languages/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Run' })).toBeNull()
    act(() => handles?.workspace.openDocument(ordinary.id))
    expect(await screen.findByText('21', { exact: false })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Run' })).toBeNull()
    expect(FakeWorker.instances).toHaveLength(0)
  })

  it('collapses cells marked collapsed/hide and runs all cells in order from the toolbar', async () => {
    const file = await writeStoredTextFile(
      'Course.lab.md',
      [
        '# Lesson',
        '```python run id=setup collapsed\nx = 10\n```',
        '```python run id=plot hide\nprint(x * 2)\n```',
        '```python run id=show\nprint(x + 1)\n```',
      ].join('\n\n'),
    )
    render(
      <MemoryRouter initialEntries={[`/files/${file.id}`]}>
        <Harness files={[file]} onReady={() => {}} />
      </MemoryRouter>,
    )

    const cells = await screen.findAllByRole('region', { name: /^Python code cell \d+$/ })
    expect(cells).toHaveLength(3)
    expect(cells[0]).toHaveAttribute('data-collapsed', 'true')
    expect(cells[1]).toHaveAttribute('data-collapsed', 'true')
    expect(cells[2]).not.toHaveAttribute('data-collapsed')

    const runAll = screen.getByRole('button', { name: 'Run all cells' })
    fireEvent.click(runAll)
    expect(screen.getByRole('button', { name: 'Stop running all cells (1 of 3)' })).toBeVisible()
    expect(workerAt(0).requests).toHaveLength(1)

    await act(async () => workerAt(0).complete('ok 1'))
    expect(
      await screen.findByRole('button', { name: 'Stop running all cells (2 of 3)' }),
    ).toBeVisible()
    expect(within(cells[0] as HTMLElement).getByText('Completed')).toBeVisible()
    expect(within(cells[0] as HTMLElement).queryByText('Waiting for Run all')).toBeNull()
    expect(within(cells[2] as HTMLElement).getByText('Waiting for Run all')).toBeVisible()

    await act(async () => workerAt(0).complete('ok 2'))
    expect(
      await screen.findByRole('button', { name: 'Stop running all cells (3 of 3)' }),
    ).toBeVisible()

    await act(async () => workerAt(0).complete('ok 3'))
    expect(await screen.findByRole('button', { name: 'Run all cells' })).toBeVisible()
    expect(within(cells[1] as HTMLElement).getByText('ok 2')).toBeVisible()
    expect(cells[1]).toHaveAttribute('data-collapsed', 'true')
  })

  it('exposes Reading appearance controls on lab documents and persists shared preferences', async () => {
    localStorage.removeItem('gamma-reader.markdown-reading-preferences')
    const file = await writeStoredTextFile(
      'Appearance.lab.md',
      ['# Appearance', '```python run id=cell-1\nprint(1)\n```'].join('\n\n'),
    )
    render(
      <MemoryRouter initialEntries={[`/files/${file.id}`]}>
        <Harness files={[file]} onReady={() => {}} />
      </MemoryRouter>,
    )

    const appearanceButton = await screen.findByRole('button', { name: 'Reading appearance' })
    fireEvent.click(appearanceButton)

    fireEvent.change(screen.getByRole('slider', { name: 'Text size' }), {
      target: { value: '17' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Full width' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }))

    const article = screen.getByRole('article')
    expect(article).toHaveStyle({ fontSize: '17px', maxWidth: 'none' })
    expect(article).toHaveAttribute('data-reading-width', 'full')
    expect(article.parentElement).toHaveAttribute('data-reading-theme', 'dark')
    expect(localStorage.getItem('gamma-reader.markdown-reading-preferences')).toBe(
      JSON.stringify({ fontSize: 17, width: 'full', theme: 'dark' }),
    )
  })
})
