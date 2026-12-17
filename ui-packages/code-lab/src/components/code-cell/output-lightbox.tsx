import { ChevronLeft, ChevronRight, Maximize2, Minus, Plus, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import styles from './output-lightbox.module.scss'

export type LightboxFigure = Readonly<{
  outputIndex: number
  src: string
  alt: string
  logicalWidth?: number
}>

type OutputLightboxProps = {
  figures: readonly LightboxFigure[]
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
}

const minZoom = 0.25
const maxZoom = 4
const zoomStep = 0.25

const clampZoom = (value: number) =>
  Math.max(minZoom, Math.min(maxZoom, Math.round(value * 100) / 100))

export const OutputLightbox = ({ figures, index, onIndexChange, onClose }: OutputLightboxProps) => {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const [fit, setFit] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [measuredWidth, setMeasuredWidth] = useState(0)

  const clampedIndex = Math.max(0, Math.min(index, figures.length - 1))
  const figure = figures[clampedIndex]
  const figureSrc = figure?.src ?? ''
  const hasPrevious = clampedIndex > 0
  const hasNext = clampedIndex < figures.length - 1

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal()
    } else {
      dialog.setAttribute('open', '')
    }
    return () => {
      if (typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
    }
  }, [])

  useEffect(() => {
    if (!figureSrc) return
    setFit(true)
    setZoom(1)
    const img = imgRef.current
    const initialWidth = img?.complete ? img.naturalWidth || Math.round(img.clientWidth) : 0
    setMeasuredWidth(initialWidth)
  }, [figureSrc])

  const selectFigure = useCallback(
    (nextIndex: number) => {
      onIndexChange(nextIndex)
    },
    [onIndexChange],
  )

  const changeZoom = useCallback((next: number) => {
    setFit(false)
    setZoom(clampZoom(next))
  }, [])

  const baseWidth = figure?.logicalWidth ?? measuredWidth

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'ArrowLeft' && hasPrevious) {
        event.preventDefault()
        event.stopPropagation()
        selectFigure(clampedIndex - 1)
      } else if (event.key === 'ArrowRight' && hasNext) {
        event.preventDefault()
        event.stopPropagation()
        selectFigure(clampedIndex + 1)
      } else if ((event.key === '+' || event.key === '=') && baseWidth > 0) {
        event.preventDefault()
        changeZoom(zoom + zoomStep)
      } else if (event.key === '-' && baseWidth > 0) {
        event.preventDefault()
        changeZoom(zoom - zoomStep)
      } else if (event.key === '0') {
        event.preventDefault()
        setFit(true)
        setZoom(1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [baseWidth, changeZoom, clampedIndex, hasNext, hasPrevious, selectFigure, zoom])

  if (!figure) return null

  const zoomUnavailable = baseWidth === 0

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-label={`Preview ${figure.alt}`}
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault()
          onClose()
        }
      }}
      onClick={event => {
        if (event.target === event.currentTarget) {
          onClose()
          return
        }
        if (
          event.target instanceof HTMLElement &&
          event.target.dataset.lightboxBackdrop === 'true'
        ) {
          const rect = event.target.getBoundingClientRect()
          const clickedScrollbar =
            (event.target.clientWidth > 0 &&
              event.clientX >= rect.left + event.target.clientWidth) ||
            (event.target.clientHeight > 0 && event.clientY >= rect.top + event.target.clientHeight)
          if (!clickedScrollbar) onClose()
        }
      }}
    >
      <header className={styles.toolbar}>
        <strong className={styles.title} title={figure.alt}>
          {figure.alt}
        </strong>
        {figures.length > 1 ? (
          <span className={styles.position}>
            {clampedIndex + 1} / {figures.length}
          </span>
        ) : (
          <span className={styles.position} aria-hidden="true" />
        )}
        <div className={styles.actions}>
          <button
            type="button"
            aria-label="Zoom out"
            title="Zoom out (-)"
            disabled={zoomUnavailable || (!fit && zoom <= minZoom)}
            onClick={() => changeZoom(zoom - zoomStep)}
          >
            <Minus size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.zoomValue}
            aria-label="Reset zoom to 100%"
            title="Actual size (100%)"
            disabled={zoomUnavailable}
            onClick={() => changeZoom(1)}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            title="Zoom in (+)"
            disabled={zoomUnavailable || (!fit && zoom >= maxZoom)}
            onClick={() => changeZoom(zoom + zoomStep)}
          >
            <Plus size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={fit ? styles.activeButton : undefined}
            aria-pressed={fit}
            title="Fit to screen (0)"
            onClick={() => {
              setFit(true)
              setZoom(1)
            }}
          >
            <Maximize2 size={14} aria-hidden="true" />
            Fit
          </button>
          <button
            type="button"
            aria-label="Close figure preview"
            title="Close (Esc)"
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      </header>
      <div className={styles.stage} data-lightbox-backdrop="true">
        <div className={`${styles.mat} ${fit ? styles.fitMat : ''}`}>
          <img
            ref={imgRef}
            src={figure.src}
            alt={figure.alt}
            className={`${styles.image} ${fit ? styles.fitImage : ''}`}
            style={
              fit || baseWidth === 0 ? undefined : { width: `${Math.round(baseWidth * zoom)}px` }
            }
            onLoad={event => {
              const width =
                event.currentTarget.naturalWidth || Math.round(event.currentTarget.clientWidth)
              if (width > 0) setMeasuredWidth(width)
            }}
          />
        </div>
        {figures.length > 1 && (
          <>
            <button
              type="button"
              className={`${styles.nav} ${styles.previous}`}
              aria-label="Previous figure"
              title="Previous figure (←)"
              disabled={!hasPrevious}
              onClick={() => selectFigure(clampedIndex - 1)}
            >
              <ChevronLeft size={22} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`${styles.nav} ${styles.next}`}
              aria-label="Next figure"
              title="Next figure (→)"
              disabled={!hasNext}
              onClick={() => selectFigure(clampedIndex + 1)}
            >
              <ChevronRight size={22} aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    </dialog>
  )
}
