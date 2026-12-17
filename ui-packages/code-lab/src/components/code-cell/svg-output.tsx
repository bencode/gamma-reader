import DOMPurify from 'dompurify'

export type SanitizedSvg = Readonly<{
  markup: string
  width?: number
}>

const svgNamespace = 'http://www.w3.org/2000/svg'
const xmlnsNamespace = 'http://www.w3.org/2000/xmlns/'

const parsePositiveNumber = (raw: string | null): number | undefined => {
  if (!raw) return undefined
  const match = /^\s*([0-9]+(?:\.[0-9]+)?)(?:px)?\s*$/i.exec(raw)
  if (!match) return undefined
  const value = Number(match[1])
  return Number.isFinite(value) && value > 0 ? Math.max(1, Math.round(value)) : undefined
}

const parseViewBoxSize = (raw: string | null): { width: number; height: number } | null => {
  if (!raw) return null
  const parts = raw
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  if (parts.length !== 4 || parts.some(value => !Number.isFinite(value))) return null
  const width = parts[2]
  const height = parts[3]
  if (width === undefined || height === undefined || width <= 0 || height <= 0) return null
  return { width, height }
}

export const sanitizeSvgMarkup = (svg: string): SanitizedSvg | null => {
  const cleaned = DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['script', 'foreignObject'],
  })
  const template = document.createElement('template')
  template.innerHTML = cleaned
  const root = template.content.querySelector('svg')
  if (!root) return null

  if (root.namespaceURI !== svgNamespace && !root.getAttributeNS(xmlnsNamespace, 'xmlns')) {
    root.setAttributeNS(xmlnsNamespace, 'xmlns', svgNamespace)
  }

  const viewBox = parseViewBoxSize(root.getAttribute('viewBox'))
  const explicitWidth = parsePositiveNumber(root.getAttribute('width'))
  const explicitHeight = parsePositiveNumber(root.getAttribute('height'))
  if (viewBox && (explicitWidth === undefined || explicitHeight === undefined)) {
    if (explicitWidth === undefined) root.setAttribute('width', String(viewBox.width))
    if (explicitHeight === undefined) root.setAttribute('height', String(viewBox.height))
  }

  const width = explicitWidth ?? (viewBox ? Math.max(1, Math.round(viewBox.width)) : undefined)
  const markup = new XMLSerializer().serializeToString(root)
  return width !== undefined ? { markup, width } : { markup }
}
