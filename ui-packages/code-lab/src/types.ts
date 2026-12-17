import type { ReactNode } from 'react'

export type CodeLabLanguage = 'scheme' | 'clojure' | 'python' | 'typescript'

export type CodeLabCell = Readonly<{
  id: string
  language: CodeLabLanguage
  source: string
  collapsed?: boolean
}>

export type CodeLabOutput =
  | Readonly<{ kind: 'stdout' | 'stderr' | 'text'; text: string }>
  | Readonly<{ kind: 'html'; html: string }>
  | Readonly<{ kind: 'latex'; latex: string }>
  | Readonly<{ kind: 'svg'; svg: string }>
  | Readonly<{ kind: 'image'; mediaType: 'image/png'; base64: string; width?: number }>

export type CodeLabExecutionResult = Readonly<{
  outputs: readonly CodeLabOutput[]
  error: string | null
}>

export type CodeLabCellPhase = 'idle' | 'loading' | 'running' | 'succeeded' | 'failed' | 'stopped'

export type CodeLabProviderProps = {
  cells: readonly CodeLabCell[]
  onCellChange?: (cellId: string, source: string) => void
  // Where Shift+Enter goes after running a cell; without it, Shift+Enter only runs.
  onCellAdvance?: (cellId: string) => void
  // The cell the reader is in, which the host keeps, and how it learns the reader moved into one.
  currentCellId?: string | null
  onCellFocus?: (cellId: string) => void
  children: ReactNode
}

export type CodeCellProps = {
  cellId: string
}
