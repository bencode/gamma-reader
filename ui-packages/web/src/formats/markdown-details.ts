import type { Data, Parent, PhrasingContent, Root, RootContent } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import { type Plugin, unified } from 'unified'

export interface MarkdownDetailsNode extends Parent {
  type: 'markdownDetails'
  data?: Data & {
    hName: 'details'
    hProperties: { open?: boolean }
  }
  children: RootContent[]
}

export interface MarkdownSummaryNode extends Parent {
  type: 'markdownSummary'
  data?: Data & {
    hName: 'summary'
    hProperties?: Record<string, unknown>
  }
  children: PhrasingContent[]
}

declare module 'mdast' {
  interface RootContentMap {
    markdownDetails: MarkdownDetailsNode
    markdownSummary: MarkdownSummaryNode
  }
}

const OPEN_ATTR = String.raw`(?:\s+open(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)?`
// Matches only whitelisted <details>, <summary>...</summary>, and </details> tags;
// tags with any other attributes (e.g. onclick) do not match and stay inert raw HTML.
const DETAILS_TOKEN_RE = new RegExp(
  `<details(${OPEN_ATTR})\\s*>|<summary>([\\s\\S]*?)<\\/summary>|<\\/details\\s*>`,
  'gi',
)

const fragmentParser = unified().use(remarkParse).use(remarkGfm).use(remarkMath)

type PrepareMarkdown = (source: string) => string

const stripPositions = (node: Root | RootContent): void => {
  if ('position' in node) delete node.position
  if ('children' in node && Array.isArray(node.children)) {
    for (const child of node.children) stripPositions(child as RootContent)
  }
}

const parseFragment = (raw: string, prepare: PrepareMarkdown): RootContent[] => {
  const trimmed = raw.trim()
  if (!trimmed) return []
  const tree = fragmentParser.parse(prepare(trimmed))
  stripPositions(tree)
  return tree.children
}

const BLOCKED_TAG_BODY_RE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi

const parseSummaryPhrasing = (raw: string, prepare: PrepareMarkdown): PhrasingContent[] => {
  const cleaned = raw.replace(BLOCKED_TAG_BODY_RE, '').trim()
  if (!cleaned) return []
  const nodes = parseFragment(cleaned, prepare)
  const first = nodes[0]
  if (nodes.length === 1 && first?.type === 'paragraph') return first.children
  if (nodes.every(node => node.type === 'html')) return []
  return [{ type: 'text', value: cleaned }]
}

const buildSummary = (raw: string, prepare: PrepareMarkdown): MarkdownSummaryNode => ({
  type: 'markdownSummary',
  data: { hName: 'summary' },
  children: parseSummaryPhrasing(raw, prepare),
})

const buildDetails = (
  open: boolean,
  summary: string | null,
  body: RootContent[],
  prepare: PrepareMarkdown,
): MarkdownDetailsNode => ({
  type: 'markdownDetails',
  data: {
    hName: 'details',
    hProperties: open ? { open: true } : {},
  },
  children: [...(summary !== null ? [buildSummary(summary, prepare)] : []), ...body],
})

type Frame = {
  open: boolean
  summary: string | null
  children: RootContent[]
}

const transformParent = (parent: Parent, prepare: PrepareMarkdown): void => {
  const output: RootContent[] = []
  const stack: Frame[] = []

  const append = (node: RootContent) => {
    const top = stack.at(-1)
    if (top) top.children.push(node)
    else output.push(node)
  }

  const appendFragment = (raw: string) => {
    for (const node of parseFragment(raw, prepare)) {
      if ('children' in node && Array.isArray(node.children)) {
        transformParent(node as Parent, prepare)
      }
      append(node)
    }
  }

  for (const child of parent.children as RootContent[]) {
    if (child.type === 'html') {
      DETAILS_TOKEN_RE.lastIndex = 0
      const matches = [...child.value.matchAll(DETAILS_TOKEN_RE)]
      if (matches.length > 0) {
        let cursor = 0
        for (const match of matches) {
          const index = match.index ?? 0
          const before = child.value.slice(cursor, index)
          if (before.trim()) appendFragment(before)

          const rawTag = match[0]
          if (/^<details\b/i.test(rawTag)) {
            stack.push({
              open: Boolean(match[1]?.trim()),
              summary: null,
              children: [],
            })
          } else if (/^<summary>/i.test(rawTag)) {
            const top = stack.at(-1)
            if (top && top.summary === null && top.children.length === 0) {
              top.summary = match[2] ?? ''
            } else {
              appendFragment(match[2] ?? '')
            }
          } else if (stack.length > 0) {
            const frame = stack.pop()
            if (frame) {
              append(buildDetails(frame.open, frame.summary, frame.children, prepare))
            }
          }

          cursor = index + rawTag.length
        }

        const after = child.value.slice(cursor)
        if (after.trim()) appendFragment(after)
        continue
      }
    }

    if ('children' in child && Array.isArray(child.children)) {
      transformParent(child as Parent, prepare)
    }
    append(child)
  }

  // Unclosed <details> (e.g., while a message is still streaming): keep summary and body readable.
  while (stack.length > 0) {
    const frame = stack.shift()
    if (!frame) break
    if (frame.summary !== null) {
      const phrasing = parseSummaryPhrasing(frame.summary, prepare)
      if (phrasing.length > 0) {
        output.push({ type: 'paragraph', children: phrasing })
      }
    }
    output.push(...frame.children)
  }

  parent.children = output
}

// Whitelists standard <details> / <summary> blocks while keeping all other raw HTML skipped.
export const remarkDetails: Plugin<[PrepareMarkdown?], Root> =
  (prepare = source => source) =>
  tree => {
    transformParent(tree, prepare)
  }
