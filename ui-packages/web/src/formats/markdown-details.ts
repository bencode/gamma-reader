import type { Parent, PhrasingContent, Root, RootContent } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import { type Plugin, unified } from 'unified'

const OPEN_ATTR = String.raw`(?:\s+open(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)?`
const OPEN_ONLY_RE = new RegExp(`^\\s*<details(${OPEN_ATTR})\\s*>\\s*$`, 'i')
const OPEN_WITH_SUMMARY_RE = new RegExp(
  `^\\s*<details(${OPEN_ATTR})\\s*>\\s*<summary>([\\s\\S]*?)<\\/summary>([\\s\\S]*)$`,
  'i',
)
const SINGLE_BLOCK_RE = new RegExp(
  `^\\s*<details(${OPEN_ATTR})\\s*>([\\s\\S]*?)<\\/details>\\s*$`,
  'i',
)
const LEADING_SUMMARY_RE = /^\s*<summary>([\s\S]*?)<\/summary>\s*/i
const SUMMARY_ONLY_RE = /^\s*<summary>([\s\S]*?)<\/summary>\s*$/i
const CLOSE_RE = /^\s*<\/details>\s*$/i

const inlineParser = unified().use(remarkParse).use(remarkGfm).use(remarkMath)

type DetailsNode = {
  type: 'markdownDetails'
  data: {
    hName: 'details'
    hProperties: { open?: boolean }
  }
  children: RootContent[]
}

type SummaryNode = {
  type: 'markdownSummary'
  data: {
    hName: 'summary'
  }
  children: PhrasingContent[]
}

const parseSummary = (raw: string): SummaryNode => {
  const tree = inlineParser.parse(raw.trim())
  const first = tree.children[0]
  const children: PhrasingContent[] =
    first && 'children' in first && first.type === 'paragraph'
      ? (first.children as PhrasingContent[])
      : [{ type: 'text', value: raw.trim() }]
  return {
    type: 'markdownSummary',
    data: { hName: 'summary' },
    children,
  }
}

const buildDetails = (open: boolean, summary: string | null, body: RootContent[]): DetailsNode => ({
  type: 'markdownDetails',
  data: {
    hName: 'details',
    hProperties: open ? { open: true } : {},
  },
  children: [
    ...(summary !== null ? [parseSummary(summary) as unknown as RootContent] : []),
    ...body,
  ],
})

const parseSingleBlock = (open: boolean, inner: string): DetailsNode => {
  let summary: string | null = null
  let rest = inner
  const summaryMatch = rest.match(LEADING_SUMMARY_RE)
  if (summaryMatch) {
    summary = summaryMatch[1] ?? ''
    rest = rest.slice(summaryMatch[0].length)
  }
  const bodyTree = inlineParser.parse(rest.trim())
  transformParent(bodyTree)
  return buildDetails(open, summary, bodyTree.children)
}

type Frame = {
  open: boolean
  summary: string | null
  openNode: RootContent
  children: RootContent[]
}

const transformParent = (parent: Parent): void => {
  const output: RootContent[] = []
  const stack: Frame[] = []

  const append = (node: RootContent) => {
    const top = stack.at(-1)
    if (top) top.children.push(node)
    else output.push(node)
  }

  for (const child of parent.children as RootContent[]) {
    if (child.type === 'html') {
      const value = child.value

      // Self-contained single HTML block (no blank lines around body) without nested <details.
      const single = value.match(SINGLE_BLOCK_RE)
      if (single && !/<details\b/i.test(single[2] ?? '')) {
        append(
          parseSingleBlock(Boolean(single[1]?.trim()), single[2] ?? '') as unknown as RootContent,
        )
        continue
      }

      const openWithSummary = value.match(OPEN_WITH_SUMMARY_RE)
      if (openWithSummary) {
        const trailing = (openWithSummary[3] ?? '').trim()
        const initialChildren = trailing ? inlineParser.parse(trailing).children : []
        stack.push({
          open: Boolean(openWithSummary[1]?.trim()),
          summary: openWithSummary[2] ?? '',
          openNode: child,
          children: initialChildren,
        })
        continue
      }

      const openOnly = value.match(OPEN_ONLY_RE)
      if (openOnly) {
        stack.push({
          open: Boolean(openOnly[1]?.trim()),
          summary: null,
          openNode: child,
          children: [],
        })
        continue
      }

      const top = stack.at(-1)
      if (top && top.summary === null && top.children.length === 0) {
        const summaryOnly = value.match(SUMMARY_ONLY_RE)
        if (summaryOnly) {
          top.summary = summaryOnly[1] ?? ''
          continue
        }
      }

      if (CLOSE_RE.test(value) && stack.length > 0) {
        const frame = stack.pop()
        if (frame) {
          append(buildDetails(frame.open, frame.summary, frame.children) as unknown as RootContent)
        }
        continue
      }
    }

    if ('children' in child && Array.isArray(child.children)) {
      transformParent(child as Parent)
    }
    append(child)
  }

  // Unclosed <details> (e.g., while a message is still streaming): leave original nodes readable.
  while (stack.length > 0) {
    const frame = stack.shift()
    if (!frame) break
    output.push(frame.openNode, ...frame.children)
  }

  parent.children = output
}

// Whitelists standard <details> / <summary> blocks while keeping all other raw HTML skipped.
export const remarkDetails: Plugin<[], Root> = () => tree => {
  transformParent(tree)
}
