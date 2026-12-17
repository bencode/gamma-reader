import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Root } from 'mdast'
import type { Plugin } from 'unified'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Markdown } from './markdown'
import type { MarkdownImageResolver } from './markdown-image'

const { draw } = vi.hoisted(() => ({ draw: vi.fn() }))
vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: draw } }))
beforeEach(() => {
  draw.mockReset()
  draw.mockResolvedValue({
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>Diagram</text></svg>',
  })
})

describe('shared Markdown', () => {
  it.each(['reader', 'chat'] as const)('renders four formula delimiters in %s', variant => {
    const { container } = render(
      <Markdown
        variant={variant}
        text={String.raw`Inline $E=mc^2$ and \(e^{i\pi}+1=0\).

$$\int_0^1 x\,dx = \frac12$$

\[\begin{pmatrix}a&b\\c&d\end{pmatrix}\]`}
      />,
    )
    expect(container.querySelectorAll('.katex')).toHaveLength(4)
    expect(container.querySelectorAll('.katex-display')).toHaveLength(2)
    expect(container.querySelectorAll('.katex-error')).toHaveLength(0)
    expect(container.querySelector('[data-math-source]')).toHaveAttribute(
      'data-math-source',
      'E=mc^2',
    )
  })

  it('renders math with the current KaTeX class names matching the imported stylesheet', () => {
    const { container } = render(
      <Markdown
        variant="reader"
        text={String.raw`Inline $A^\top \ne \mathbf 0$ and $h_9 = 1$.

$$\boxed{A^\top A\hat{\mathbf x} = A^\top\mathbf b}$$`}
      />,
    )
    expect(container.querySelectorAll('.katex-error')).toHaveLength(0)
    expect(container.querySelectorAll('.katex .katex-sizing').length).toBeGreaterThan(0)
    expect(container.querySelectorAll('.katex .katex-inner').length).toBeGreaterThan(0)
    expect(container.querySelectorAll('.katex .sizing')).toHaveLength(0)
    expect(container.querySelectorAll('.katex .inner')).toHaveLength(0)
  })

  it('renders whitelisted details and summary blocks with nested Markdown and math while keeping other HTML inert', () => {
    const { container } = render(
      <Markdown
        variant="reader"
        text={String.raw`<details><summary>解答</summary>

由定理 1，$A^\top A\hat{\mathbf x}=A^\top\mathbf b$。

</details>

<details open><summary>默认展开 \(Ax=b\)</summary>
单块正文 \(x^2\) 与 \[y^2\]
</details>

<details><summary><script>alert(1)</script>安全标题</summary>

<script>alert(2)</script>

正文

</details>

<details onclick="alert(1)"><summary>非法属性</summary>

内容

</details>`}
      />,
    )
    const details = container.querySelectorAll('details.markdown-details')
    expect(details).toHaveLength(3)
    expect(details[0]).not.toHaveAttribute('open')
    expect(details[0]?.querySelector('summary.markdown-summary')).toHaveTextContent('解答')
    expect(details[0]?.querySelector('.katex')).not.toBeNull()

    expect(details[1]).toHaveAttribute('open')
    expect(details[1]?.querySelector('summary.markdown-summary .katex')).not.toBeNull()
    expect(details[1]?.querySelectorAll('.katex').length).toBeGreaterThanOrEqual(3)

    expect(details[2]?.querySelector('summary.markdown-summary')).toHaveTextContent('安全标题')
    expect(details[2]).toHaveTextContent('正文')

    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('[onclick]')).toBeNull()
  })

  it('handles adjacent, nested, summary-less, and streaming unclosed details without losing content', () => {
    const { container } = render(
      <Markdown
        variant="chat"
        text={`<details><summary>A</summary>foo</details>
<details><summary>B</summary>bar</details>

<details><summary>Outer</summary>
<details><summary>Inner</summary>
Nested body
</details>
</details>

<details>
Para 1

Para 2
</details>

<details><summary>Streaming title</summary>

Still streaming`}
      />,
    )
    const topDetails = container.querySelectorAll(
      ':scope > .markdown-content > details.markdown-details',
    )
    expect(topDetails).toHaveLength(4)
    expect(topDetails[0]).toHaveTextContent('A')
    expect(topDetails[0]).toHaveTextContent('foo')
    expect(topDetails[1]).toHaveTextContent('B')
    expect(topDetails[1]).toHaveTextContent('bar')
    expect(topDetails[2]?.querySelector('details.markdown-details')).toHaveTextContent(
      'Nested body',
    )
    expect(topDetails[3]).toHaveTextContent('Para 1')
    expect(topDetails[3]).toHaveTextContent('Para 2')
    expect(container).toHaveTextContent('Streaming title')
    expect(container).toHaveTextContent('Still streaming')
  })

  it('accepts component and plugin extensions while keeping default math and links', () => {
    const annotate: Plugin<[], Root> = () => tree => {
      tree.children.forEach(node => {
        if (node.type === 'code') node.data = { hProperties: { dataExample: 'extended' } }
      })
    }
    const { container } = render(
      <Markdown
        variant="reader"
        text={'# Lesson\n\n$x^2$ [Reference](https://example.test)\n\n```text\nhello\n```'}
        remarkPlugins={[annotate]}
        components={{ h1: ({ children }) => <h1 data-lesson>{children}</h1> }}
      />,
    )
    expect(screen.getByRole('heading', { name: 'Lesson' })).toHaveAttribute('data-lesson')
    expect(container.querySelector('code[data-example="extended"]')).toHaveTextContent('hello')
    expect(container.querySelector('.katex')).not.toBeNull()
    expect(screen.getByRole('link')).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('preserves code and highlights only recognized language fences', () => {
    const text =
      'Inline ``f\\(x\\) `$a$` ``\n\n```typescript\nconst formula = "$$x$$"\n```\n\n~~~unknown-language\n\\[x\\]\n~~~\n\n```text\n$$unfinished code'
    const { container } = render(<Markdown variant="chat" text={text} />)
    expect(container.querySelector('.katex')).toBeNull()
    expect(container.querySelector('.hljs-keyword')).toHaveTextContent('const')
    expect(container.querySelector('code')).toHaveTextContent('f\\(x\\) `$a$`')
    expect(container.querySelector('.language-unknown-language')).toHaveTextContent('\\[x\\]')
    expect(container.querySelector('.language-text')).toHaveTextContent('$$unfinished code')
  })

  it.each([
    ['clojure', '(defn greet [name] (str "Hello " name))'],
    ['clj', '(defn greet [name] (str "Hello " name))'],
    ['scheme', '(define (square x) (* x x))'],
    ['scm', '(define (square x) (* x x))'],
    ['dockerfile', 'FROM node:24'],
    ['docker', 'FROM node:24'],
    ['powershell', '$name = "reader"'],
    ['ps1', '$name = "reader"'],
  ])('highlights the additional %s language fence', (language, source) => {
    const { container } = render(
      <Markdown variant="reader" text={`\`\`\`${language}\n${source}\n\`\`\``} />,
    )
    const code = container.querySelector('pre code')

    expect(code).toHaveClass('hljs', `language-${language}`)
    expect(code?.querySelector('[class^="hljs-"]')).not.toBeNull()
  })

  it.each(['', 'text', 'txt', 'plaintext', 'unknown-language'])(
    'keeps the %s language fence as plain text',
    language => {
      const { container } = render(
        <Markdown variant="chat" text={`\`\`\`${language}\nconst untyped = "plain"\n\`\`\``} />,
      )
      const code = container.querySelector('pre code')

      expect(code).toHaveTextContent('const untyped = "plain"')
      expect(code?.querySelector('[class^="hljs-"]')).toBeNull()
    },
  )

  it('keeps incomplete formulas readable and renders completed streamed content', () => {
    const view = render(<Markdown variant="chat" text={'Before\n\n$$\n\\frac{1}'} />)
    expect(view.container.querySelector('.katex')).toBeNull()
    expect(view.container).toHaveTextContent('$$')
    view.rerender(<Markdown variant="chat" text={'Before\n\n$$\n\\frac{1}{2}\n$$\n\nAfter'} />)
    expect(view.container.querySelectorAll('.katex-display')).toHaveLength(1)
    expect(view.container).toHaveTextContent('After')
    view.rerender(<Markdown variant="chat" text={'$\\notACommand{a}$\n\nStill readable'} />)
    expect(view.container).toHaveTextContent('\\notACommand')
    expect(view.container).toHaveTextContent('Still readable')
  })

  it('renders a completed Mermaid fence, retains source on failure, and ignores incomplete fences', async () => {
    const view = render(<Markdown variant="reader" text={'```mermaid\nflowchart LR\nA --> B'} />)
    expect(draw).not.toHaveBeenCalled()
    expect(view.container.querySelector('pre')).toHaveTextContent('A --> B')
    view.rerender(<Markdown variant="reader" text={'```mermaid\nflowchart LR\nA --> B\n```'} />)
    expect(
      await screen.findByRole('img', { name: 'Mermaid diagram: flowchart LR\nA --> B' }),
    ).toHaveAttribute('src', expect.stringContaining('data:image/svg+xml'))
    expect(draw).toHaveBeenCalledWith(
      expect.any(String),
      'flowchart LR\nA --> B',
      expect.any(HTMLElement),
    )
    expect(view.container.querySelector('[data-diagram-source]')).toHaveAttribute(
      'data-diagram-source',
      'flowchart LR\nA --> B',
    )
    const report = vi.spyOn(console, 'warn').mockImplementation(() => {})
    draw.mockRejectedValueOnce(new Error('Invalid diagram'))
    view.rerender(<Markdown variant="reader" text={'```mermaid\ninvalid diagram\n```'} />)
    await waitFor(() => expect(report).toHaveBeenCalled())
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(view.container.querySelector('code')).toHaveTextContent('invalid diagram')
    expect(document.querySelector('[style*="-10000px"]')).not.toBeInTheDocument()
  })

  it('preserves a completed diagram while the surrounding message streams', async () => {
    const text = '```mermaid\nflowchart LR\nA --> B\n```'
    const view = render(<Markdown variant="chat" text={text} />)
    const diagram = await screen.findByRole('img', { name: /^Mermaid diagram/ })
    view.rerender(<Markdown variant="chat" text={`${text}\n\nMore explanation`} />)
    expect(screen.getByRole('img', { name: /^Mermaid diagram/ })).toBe(diagram)
    expect(draw).toHaveBeenCalledTimes(1)
  })

  it('does not replace a new diagram with an older asynchronous result', async () => {
    let resolveOld: (value: { svg: string }) => void = () => {
      throw new Error('Render has not started')
    }
    draw.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveOld = resolve
        }),
    )
    const view = render(<Markdown variant="chat" text={'```mermaid\nflowchart LR\nA --> B\n```'} />)
    await waitFor(() => expect(draw).toHaveBeenCalledTimes(1))
    view.rerender(<Markdown variant="chat" text={'```mermaid\nflowchart LR\nC --> D\n```'} />)
    const diagram = await screen.findByRole('img', { name: /^Mermaid diagram/ })
    const current = diagram.getAttribute('src')
    resolveOld({ svg: '<svg>Old</svg>' })
    await waitFor(() =>
      expect(document.querySelector('[style*="-10000px"]')).not.toBeInTheDocument(),
    )
    expect(diagram).toHaveAttribute('src', current)
  })

  it('keeps external content inert while preserving normal Markdown links', () => {
    const { container } = render(
      <Markdown
        variant="chat"
        text={
          '<script>alert(1)</script>\n\n[Link](https://example.test)\n\n![Photo](https://example.test/image.png)\n\n$\\href{javascript:alert(1)}{click}$'
        }
      />,
    )
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByRole('link', { name: 'Link' })).toHaveAttribute('rel', 'noopener noreferrer')
    expect(container.querySelector('[href^="javascript:"]')).toBeNull()
  })

  it('renders a resolved local image and releases its object URL', async () => {
    const resolve: MarkdownImageResolver = vi.fn(async () => new Blob(['image']))
    const view = render(
      <Markdown
        variant="reader"
        text="![Architecture](./diagram.svg?raw#overview)"
        images={{ basePath: 'docs/readme.md', resolve }}
      />,
    )

    expect(await screen.findByRole('img', { name: 'Architecture' })).toHaveAttribute(
      'src',
      'blob:gamma-reader-preview#overview',
    )
    expect(resolve).toHaveBeenCalledWith('./diagram.svg?raw#overview', 'docs/readme.md')

    view.unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:gamma-reader-preview')
  })

  it('releases a local image immediately when the browser cannot decode it', async () => {
    const resolve: MarkdownImageResolver = vi.fn(async () => new Blob(['invalid image']))
    const view = render(
      <Markdown
        variant="reader"
        text="![Broken](broken.svg)"
        images={{ basePath: 'readme.md', resolve }}
      />,
    )
    const image = await screen.findByRole('img', { name: 'Broken' })

    fireEvent.error(image)
    expect(screen.queryByRole('img', { name: 'Broken' })).not.toBeInTheDocument()
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)

    view.unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
  })

  it('does not replace a new local image with an older asynchronous result', async () => {
    let resolveOld: (blob: Blob) => void = () => {
      throw new Error('Image resolution has not started')
    }
    const resolve: MarkdownImageResolver = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Blob>(done => {
            resolveOld = done
          }),
      )
      .mockResolvedValueOnce(new Blob(['new']))
    const view = render(
      <Markdown
        variant="reader"
        text="![Diagram](old.svg)"
        images={{ basePath: 'readme.md', resolve }}
      />,
    )
    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(1))

    view.rerender(
      <Markdown
        variant="reader"
        text="![Diagram](new.svg)"
        images={{ basePath: 'readme.md', resolve }}
      />,
    )
    expect(await screen.findByRole('img', { name: 'Diagram' })).toHaveAttribute(
      'src',
      'blob:gamma-reader-preview',
    )

    resolveOld(new Blob(['old']))
    await Promise.resolve()
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
  })
})
