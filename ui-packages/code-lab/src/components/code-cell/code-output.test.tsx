// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CodeOutput } from './code-output'
import { sanitizeSvgMarkup } from './svg-output'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('sanitizeSvgMarkup', () => {
  it('strips scripts and foreignObject, emits valid single-xmlns XML, and backfills dimensions from viewBox', () => {
    const cleaned = sanitizeSvgMarkup(
      '<svg viewBox="0 0 320 180"><script>alert(1)</script><foreignObject><div>x</div></foreignObject><circle cx="40" cy="40" r="20"/></svg>',
    )
    expect(cleaned).not.toBeNull()
    expect(cleaned?.width).toBe(320)
    expect(cleaned?.markup).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(cleaned?.markup).toContain('width="320"')
    expect(cleaned?.markup).toContain('height="180"')
    expect(cleaned?.markup).not.toContain('script')
    expect(cleaned?.markup).not.toContain('foreignObject')

    const parsed = new DOMParser().parseFromString(cleaned?.markup ?? '', 'image/svg+xml')
    expect(parsed.querySelector('parsererror')).toBeNull()
    expect(parsed.documentElement.tagName.toLowerCase()).toBe('svg')
  })

  it('backfills numeric dimensions from viewBox when width is a percentage', () => {
    const cleaned = sanitizeSvgMarkup('<svg width="100%" viewBox="0 0 400 200"><rect/></svg>')
    expect(cleaned).not.toBeNull()
    expect(cleaned?.width).toBe(400)
    expect(cleaned?.markup).toContain('width="400"')
    expect(cleaned?.markup).toContain('height="200"')
  })

  it('returns null when markup contains no svg root', () => {
    expect(sanitizeSvgMarkup('<div>not an svg</div>')).toBeNull()
  })
})

describe('CodeOutput', () => {
  it('renders multiple generated images with logical widths and opens a zoomable lightbox', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <CodeOutput
        source="plot()"
        execution={{
          language: 'python',
          source: 'plot()',
          phase: 'succeeded',
          progress: null,
          result: {
            outputs: [
              { kind: 'image', mediaType: 'image/png', base64: 'Zmlyc3Q=', width: 520 },
              { kind: 'image', mediaType: 'image/png', base64: 'c2Vjb25k', width: 960 },
            ],
            error: null,
          },
        }}
      />,
    )

    const images = screen.getAllByRole('img', { name: 'Generated output' })
    expect(images).toHaveLength(2)
    expect(images[0]?.getAttribute('src')).toBe('data:image/png;base64,Zmlyc3Q=')
    expect(images[0]?.style.width).toBe('520px')
    expect(images[1]?.getAttribute('src')).toBe('data:image/png;base64,c2Vjb25k')
    expect(images[1]?.style.width).toBe('960px')
    expect(errorSpy).not.toHaveBeenCalled()

    const triggers = screen.getAllByRole('button', { name: 'Enlarge Generated output' })
    fireEvent.click(triggers[0] as HTMLElement)

    const dialog = screen.getByRole('dialog', { name: 'Preview Generated output' })
    expect(within(dialog).getByText('1 / 2')).toBeTruthy()
    expect(within(dialog).getByRole('img').getAttribute('src')).toBe(
      'data:image/png;base64,Zmlyc3Q=',
    )

    fireEvent.click(within(dialog).getByRole('button', { name: 'Zoom in' }))
    expect(within(dialog).getByRole('button', { name: 'Reset zoom to 100%' }).textContent).toBe(
      '125%',
    )
    expect(within(dialog).getByRole('img').style.width).toBe('650px')

    fireEvent.click(within(dialog).getByRole('button', { name: 'Next figure' }))
    expect(within(dialog).getByText('2 / 2')).toBeTruthy()
    expect(within(dialog).getByRole('img').getAttribute('src')).toBe(
      'data:image/png;base64,c2Vjb25k',
    )

    // Keyboard shortcuts work via window even when focus is on body, and ignore Ctrl/Meta chords.
    fireEvent.keyDown(window, { key: '+', ctrlKey: true })
    expect(within(dialog).getByRole('button', { name: 'Reset zoom to 100%' }).textContent).toBe(
      '100%',
    )
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(within(dialog).getByText('1 / 2')).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close figure preview' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('sanitizes HTML outputs by stripping style tags while keeping table structure', async () => {
    const { container } = render(
      <CodeOutput
        source="df"
        execution={{
          language: 'python',
          source: 'df',
          phase: 'succeeded',
          progress: null,
          result: {
            outputs: [
              {
                kind: 'html',
                html: '<style>body { display: none; }</style><table class="code-lab-dataframe"><thead><tr><th>x</th></tr></thead><tbody><tr><td>42</td></tr></tbody></table>',
              },
            ],
            error: null,
          },
        }}
      />,
    )

    expect(await screen.findByRole('cell', { name: '42' })).toBeTruthy()
    expect(container.querySelector('style')).toBeNull()
  })

  it('renders sanitized SVG outputs as isolated object URLs and revokes them on unmount', async () => {
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-svg')
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const { unmount } = render(
      <CodeOutput
        source="svg_obj"
        execution={{
          language: 'python',
          source: 'svg_obj',
          phase: 'succeeded',
          progress: null,
          result: {
            outputs: [
              {
                kind: 'svg',
                svg: '<svg viewBox="0 0 240 120"><rect width="240" height="120"/></svg>',
              },
            ],
            error: null,
          },
        }}
      />,
    )

    const img = await screen.findByRole('img', { name: 'Generated SVG output' })
    expect(img.getAttribute('src')).toBe('blob:mock-svg')
    expect(img.style.width).toBe('240px')
    expect(createUrl).toHaveBeenCalledTimes(1)

    unmount()
    await waitFor(() => expect(revokeUrl).toHaveBeenCalledWith('blob:mock-svg'))
  })
})
