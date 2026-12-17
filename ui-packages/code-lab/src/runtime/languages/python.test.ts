import { describe, expect, it } from 'vitest'
import { needsMatplotlibFont, normalizePythonResult, pythonResultToOutputs } from './python'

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

  it('detects when Python code imports plotting packages that need the CJK font', () => {
    expect(needsMatplotlibFont('import matplotlib.pyplot as plt')).toBe(true)
    expect(needsMatplotlibFont('from mpl_toolkits.mplot3d import Axes3D')).toBe(true)
    expect(needsMatplotlibFont('import numpy as np\nnp.eye(3)')).toBe(false)
  })
})
