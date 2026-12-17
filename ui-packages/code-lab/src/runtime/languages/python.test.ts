import { describe, expect, it } from 'vitest'
import { normalizePythonResult, pythonResultToOutputs } from './python'

describe('python runtime result helpers', () => {
  it('preserves multiple matplotlib figures with logical widths and supports legacy string lists', () => {
    const modern = normalizePythonResult({
      stdout: 'done\n',
      stderr: '',
      valueText: null,
      valueHtml: null,
      valueLatex: null,
      valueSvg: null,
      valueImage: null,
      imagesPng: [
        { base64: 'img-one', width: 640 },
        { base64: 'img-two', width: 1120.4 },
      ],
      error: null,
    })

    expect(pythonResultToOutputs(modern)).toEqual([
      { kind: 'stdout', text: 'done\n' },
      { kind: 'image', mediaType: 'image/png', base64: 'img-one', width: 640 },
      { kind: 'image', mediaType: 'image/png', base64: 'img-two', width: 1120 },
    ])

    const legacy = normalizePythonResult({
      imagesPngBase64: ['legacy-one', 'legacy-two'],
    })
    expect(pythonResultToOutputs(legacy)).toEqual([
      { kind: 'image', mediaType: 'image/png', base64: 'legacy-one' },
      { kind: 'image', mediaType: 'image/png', base64: 'legacy-two' },
    ])
  })

  it('converts Jupyter rich outputs (_repr_svg_, _repr_png_, _repr_html_, _repr_latex_) cleanly', () => {
    const result = normalizePythonResult({
      valueHtml: '<table><tr><td>1</td></tr></table>',
      valueLatex: 'A x = b',
      valueSvg: '<svg viewBox="0 0 100 50"><rect width="100" height="50"/></svg>',
      valueImage: { base64: 'cG5n', width: 320 },
    })

    expect(pythonResultToOutputs(result)).toEqual([
      { kind: 'html', html: '<table><tr><td>1</td></tr></table>' },
      { kind: 'latex', latex: 'A x = b' },
      { kind: 'svg', svg: '<svg viewBox="0 0 100 50"><rect width="100" height="50"/></svg>' },
      { kind: 'image', mediaType: 'image/png', base64: 'cG5n', width: 320 },
    ])
  })

  it('ignores malformed image entries and clamps tiny positive widths to 1', () => {
    const result = normalizePythonResult({
      imagesPng: [
        { base64: 'valid', width: -10 },
        { base64: 'tiny', width: 0.2 },
        { base64: '' },
        123,
        null,
      ],
      valueImage: { base64: 'ok', width: 0 },
      error: 'boom',
    })

    expect(result.imagesPng).toEqual([{ base64: 'valid' }, { base64: 'tiny', width: 1 }])
    expect(result.valueImage).toEqual({ base64: 'ok' })
    expect(result.stdout).toBe('')
    expect(result.error).toBe('boom')
  })
})
