// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CodeOutput } from './code-output'

describe('CodeOutput', () => {
  it('renders multiple generated images from a single cell without duplicate key warnings', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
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
                { kind: 'image', mediaType: 'image/png', base64: 'Zmlyc3Q=' },
                { kind: 'image', mediaType: 'image/png', base64: 'c2Vjb25k' },
              ],
              error: null,
            },
          }}
        />,
      )

      const images = screen.getAllByRole('img', { name: 'Generated output' })
      expect(images).toHaveLength(2)
      expect(images[0]?.getAttribute('src')).toBe('data:image/png;base64,Zmlyc3Q=')
      expect(images[1]?.getAttribute('src')).toBe('data:image/png;base64,c2Vjb25k')
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
    }
  })
})
