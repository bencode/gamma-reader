import { describe, expect, it } from 'vitest'
import { normalizePythonResult, pythonResultToOutputs } from './python'

describe('python runtime result helpers', () => {
  it('preserves multiple matplotlib figures in order', () => {
    const result = normalizePythonResult({
      stdout: 'done\n',
      stderr: '',
      valueText: null,
      valueHtml: null,
      valueLatex: null,
      imagesPngBase64: ['img-one', 'img-two'],
      error: null,
    })

    expect(pythonResultToOutputs(result)).toEqual([
      { kind: 'stdout', text: 'done\n' },
      { kind: 'image', mediaType: 'image/png', base64: 'img-one' },
      { kind: 'image', mediaType: 'image/png', base64: 'img-two' },
    ])
  })

  it('ignores malformed image entries and keeps stdout/stderr/error fields normalized', () => {
    const result = normalizePythonResult({
      imagesPngBase64: ['valid', 123, null],
      error: 'boom',
    })

    expect(result.imagesPngBase64).toEqual(['valid'])
    expect(result.stdout).toBe('')
    expect(result.error).toBe('boom')
  })
})
