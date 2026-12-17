import { Maximize2 } from 'lucide-react'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import type { CellExecution } from '../../code-lab-runtime'
import type { CodeLabOutput } from '../../types'
import { type LightboxFigure, OutputLightbox } from './output-lightbox'
import styles from './style.module.scss'

const HtmlOutput = lazy(() =>
  import('./html-output').then(module => ({ default: module.HtmlOutput })),
)
const LatexOutput = lazy(() =>
  import('./latex-output').then(module => ({ default: module.LatexOutput })),
)

type CodeOutputProps = {
  execution: CellExecution | undefined
  source: string
}

type ResolvedSvg = Readonly<{
  url: string
  width?: number
}>

const emptyOutputs: readonly CodeLabOutput[] = []
const emptySvgMap: ReadonlyMap<number, ResolvedSvg> = new Map()

const useSvgObjectUrls = (outputs: readonly CodeLabOutput[]): ReadonlyMap<number, ResolvedSvg> => {
  const [resolved, setResolved] = useState<{
    outputs: readonly CodeLabOutput[]
    map: ReadonlyMap<number, ResolvedSvg>
  }>({ outputs: emptyOutputs, map: emptySvgMap })

  useEffect(() => {
    const svgEntries = outputs
      .map((output, index) => (output.kind === 'svg' ? { index, svg: output.svg } : null))
      .filter((entry): entry is { index: number; svg: string } => entry !== null)

    if (svgEntries.length === 0) {
      setResolved(current =>
        current.map.size === 0 ? current : { outputs: emptyOutputs, map: emptySvgMap },
      )
      return
    }

    let active = true
    const createdUrls: string[] = []

    void import('./svg-output')
      .then(({ sanitizeSvgMarkup }) => {
        if (!active) return
        const next = new Map<number, ResolvedSvg>()
        for (const entry of svgEntries) {
          const sanitized = sanitizeSvgMarkup(entry.svg)
          if (!sanitized) continue
          const url = URL.createObjectURL(new Blob([sanitized.markup], { type: 'image/svg+xml' }))
          createdUrls.push(url)
          next.set(
            entry.index,
            sanitized.width !== undefined ? { url, width: sanitized.width } : { url },
          )
        }
        setResolved({ outputs, map: next })
      })
      .catch(error => {
        console.error('Unable to sanitize SVG output', error)
      })

    return () => {
      active = false
      for (const url of createdUrls) URL.revokeObjectURL(url)
    }
  }, [outputs])

  return resolved.outputs === outputs ? resolved.map : emptySvgMap
}

const keyedOutputs = (outputs: readonly CodeLabOutput[]) => {
  const seen = new Map<string, number>()
  return outputs.map((output, index) => {
    const count = (seen.get(output.kind) ?? 0) + 1
    seen.set(output.kind, count)
    return { key: `${output.kind}-${count}`, index, output }
  })
}

export const CodeOutput = ({ execution, source }: CodeOutputProps) => {
  const outputs = execution?.result?.outputs ?? emptyOutputs
  const svgUrls = useSvgObjectUrls(outputs)
  const [lightboxState, setLightboxState] = useState<{
    outputs: readonly CodeLabOutput[]
    outputIndex: number
  } | null>(null)

  const { figures, figureIndexByOutput } = useMemo(() => {
    const list: LightboxFigure[] = []
    const indexByOutput = new Map<number, number>()
    outputs.forEach((output, outputIndex) => {
      if (output.kind === 'image') {
        const figureIndex = list.length
        indexByOutput.set(outputIndex, figureIndex)
        list.push({
          outputIndex,
          src: `data:${output.mediaType};base64,${output.base64}`,
          alt: 'Generated output',
          ...(output.width !== undefined ? { logicalWidth: output.width } : {}),
        })
      } else if (output.kind === 'svg') {
        const resolved = svgUrls.get(outputIndex)
        if (!resolved) return
        const figureIndex = list.length
        indexByOutput.set(outputIndex, figureIndex)
        list.push({
          outputIndex,
          src: resolved.url,
          alt: 'Generated SVG output',
          ...(resolved.width !== undefined ? { logicalWidth: resolved.width } : {}),
        })
      }
    })
    return { figures: list, figureIndexByOutput: indexByOutput }
  }, [outputs, svgUrls])

  const activeLightboxIndex =
    lightboxState && lightboxState.outputs === outputs
      ? (figureIndexByOutput.get(lightboxState.outputIndex) ?? null)
      : null

  if (!execution) return null
  const running = execution.phase === 'loading' || execution.phase === 'running'
  const outdated = execution.result !== null && execution.source !== source
  const hasOutput =
    execution.result && (execution.result.outputs.length > 0 || execution.result.error)
  if (!running && !hasOutput && !outdated && execution.phase !== 'stopped') return null

  return (
    <div className={styles.output}>
      {outdated && (
        <div className={styles.outdated} role="status">
          Code changed · Run again
        </div>
      )}
      {running && (
        <div className={styles.progress} role="status">
          <span className={styles.progressDot} aria-hidden="true" />
          {execution.progress ?? 'Running…'}
        </div>
      )}
      {execution.phase === 'stopped' && (
        <div className={styles.muted}>
          Execution stopped. The language environment was cleared; run prerequisite cells again.
        </div>
      )}
      {execution.result &&
        keyedOutputs(outputs).map(({ key, index, output }) => {
          if (output.kind === 'image' || output.kind === 'svg') {
            const figureIndex = figureIndexByOutput.get(index)
            const figure = figureIndex !== undefined ? figures[figureIndex] : undefined
            if (!figure || figureIndex === undefined) return null
            return (
              <button
                key={key}
                type="button"
                className={styles.zoomTrigger}
                aria-label={`Enlarge ${figure.alt}`}
                title="Click to enlarge"
                onClick={() => setLightboxState({ outputs, outputIndex: index })}
              >
                <img
                  className={styles.outputImage}
                  src={figure.src}
                  alt={figure.alt}
                  style={
                    figure.logicalWidth !== undefined
                      ? { width: `${figure.logicalWidth}px` }
                      : undefined
                  }
                />
                <span className={styles.zoomHint} aria-hidden="true">
                  <Maximize2 size={14} />
                </span>
              </button>
            )
          }
          if (output.kind === 'html') {
            return (
              <div key={key} className={styles.richOutput}>
                <Suspense fallback={<span className={styles.muted}>Rendering output…</span>}>
                  <HtmlOutput html={output.html} />
                </Suspense>
              </div>
            )
          }
          if (output.kind === 'latex') {
            return (
              <div key={key} className={styles.richOutput}>
                <Suspense fallback={<span className={styles.muted}>Rendering formula…</span>}>
                  <LatexOutput latex={output.latex} />
                </Suspense>
              </div>
            )
          }
          return (
            <pre key={key} className={output.kind === 'stderr' ? styles.stderr : undefined}>
              {output.text}
            </pre>
          )
        })}
      {execution.result?.error && (
        <pre className={styles.error} role="alert">
          {execution.result.error}
        </pre>
      )}
      {activeLightboxIndex !== null && (
        <OutputLightbox
          figures={figures}
          index={activeLightboxIndex}
          onIndexChange={nextIndex => {
            const target = figures[nextIndex]
            if (target) setLightboxState({ outputs, outputIndex: target.outputIndex })
          }}
          onClose={() => setLightboxState(null)}
        />
      )}
    </div>
  )
}
