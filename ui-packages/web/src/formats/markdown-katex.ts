import type { Element, ElementContent, Root, RootContent } from 'hast'
import { fromHtmlIsomorphic } from 'hast-util-from-html-isomorphic'
import { toText } from 'hast-util-to-text'
import katex from 'katex'
import type { Plugin } from 'unified'

const classList = (node: Element): string[] => {
  const value = node.properties.className
  return Array.isArray(value) ? value.map(String) : []
}

const renderMathNode = (node: Element, displayMode: boolean): ElementContent[] => {
  const source = toText(node, { whitespace: 'pre' })
  const html = katex.renderToString(source, {
    displayMode,
    throwOnError: false,
    trust: false,
    strict: 'ignore',
    output: 'htmlAndMathml',
  })
  return fromHtmlIsomorphic(html, { fragment: true }).children as ElementContent[]
}

const transformChildren = (children: RootContent[]): RootContent[] => {
  const next: RootContent[] = []
  for (const child of children) {
    if (child.type !== 'element') {
      next.push(child)
      continue
    }
    const classes = classList(child)
    const isDisplay = classes.includes('math-display')
    const isInline = classes.includes('math-inline')
    if (isDisplay || isInline) {
      next.push(...renderMathNode(child, isDisplay))
      continue
    }
    child.children = transformChildren(child.children) as ElementContent[]
    next.push(child)
  }
  return next
}

// Renders remark-math nodes with the app's own katex package so HTML classes always match the
// imported katex.min.css, avoiding version drift from third-party rehype-katex wrappers.
export const rehypeKatex: Plugin<[], Root> = () => tree => {
  tree.children = transformChildren(tree.children)
}
