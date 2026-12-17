import type { CodeLabExecutionResult, CodeLabOutput } from '../../types'
import type { LanguageRuntime, RuntimeProgress } from '../protocol'
import cjkFontUrl from './assets/noto-sans-sc-subset.ttf?url'

const pyodideVersion = '314.0.7'
const pyodideBaseUrl = `https://cdn.jsdelivr.net/pyodide/v${pyodideVersion}/full/`
const cjkFontDir = '/usr/share/fonts/gamma-lab'
const cjkFontPath = `${cjkFontDir}/noto-sans-sc-subset.ttf`

type PyProxy = {
  toJs(options: { dict_converter: typeof Object.fromEntries }): unknown
  destroy(): void
}

type PythonExecutor = {
  (source: string): Promise<PyProxy>
  destroy(): void
}

type Pyodide = {
  loadPackagesFromImports(
    source: string,
    options: { messageCallback: (message: string) => void },
  ): Promise<void>
  runPython(source: string): unknown
  FS: {
    mkdirTree(path: string): void
    writeFile(path: string, data: Uint8Array): void
  }
  globals: {
    get(name: string): unknown
  }
}

type PyodideModule = {
  loadPyodide(options: { indexURL: string }): Promise<Pyodide>
}

export type PythonResult = {
  stdout: string
  stderr: string
  valueText: string | null
  valueHtml: string | null
  valueLatex: string | null
  imagesPngBase64: string[]
  error: string | null
}

let pyodide: Pyodide | null = null
let initialization: Promise<Pyodide> | null = null
let cjkFontRegistration: Promise<void> | null = null

const pythonExecutor = `
import base64
import importlib.util
import io
import sys
import traceback
from pyodide.code import eval_code_async

_gamma_lab_globals = {'__name__': '__main__'}
_gamma_lab_cjk_font_name = None
_gamma_lab_active_images = None

def _gamma_lab_has_matplotlib():
    return 'matplotlib' in sys.modules or importlib.util.find_spec('matplotlib') is not None

def _gamma_lab_ensure_cjk_fallback():
    if not _gamma_lab_cjk_font_name:
        return
    if 'matplotlib' not in sys.modules:
        return
    import matplotlib
    sans = matplotlib.rcParams.get('font.sans-serif')
    if isinstance(sans, str):
        sans = [sans]
    else:
        sans = list(sans) if sans is not None else []
    if _gamma_lab_cjk_font_name not in sans:
        try:
            dejavu_index = sans.index('DejaVu Sans')
            sans.insert(dejavu_index, _gamma_lab_cjk_font_name)
        except ValueError:
            sans.insert(0, _gamma_lab_cjk_font_name)
        matplotlib.rcParams['font.sans-serif'] = sans
    matplotlib.rcParams['axes.unicode_minus'] = False

def _gamma_lab_capture_open_figures(captured):
    if 'matplotlib.pyplot' not in sys.modules:
        return
    import matplotlib.pyplot as plt
    import warnings
    from matplotlib import MatplotlibDeprecationWarning
    _gamma_lab_ensure_cjk_fallback()
    figures = [plt.figure(number) for number in plt.get_fignums()]
    if not figures:
        return
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', MatplotlibDeprecationWarning)
            for figure in figures:
                buffer = io.BytesIO()
                figure.savefig(buffer, format='png', bbox_inches='tight', dpi=110)
                captured.append(base64.b64encode(buffer.getvalue()).decode())
    finally:
        plt.close('all')

def _gamma_lab_show(*_args, **_kwargs):
    if _gamma_lab_active_images is not None:
        _gamma_lab_capture_open_figures(_gamma_lab_active_images)

def _gamma_lab_install_show_hook():
    pyplot_module = sys.modules.get('matplotlib.pyplot')
    if pyplot_module is not None and pyplot_module.show is not _gamma_lab_show:
        pyplot_module.show = _gamma_lab_show

def _gamma_lab_register_cjk_font(path):
    global _gamma_lab_cjk_font_name
    import matplotlib.font_manager as fm
    import matplotlib.pyplot
    fm.fontManager.addfont(path)
    _gamma_lab_cjk_font_name = fm.FontProperties(fname=path).get_name()
    _gamma_lab_ensure_cjk_fallback()
    _gamma_lab_install_show_hook()

def _gamma_lab_latex(value):
    # Classes carry an unbound _repr_latex_; only instances follow the Jupyter protocol.
    repr_latex = None if isinstance(value, type) else getattr(value, '_repr_latex_', None)
    if not callable(repr_latex):
        return None
    try:
        latex = repr_latex()
    except Exception:
        traceback.print_exc(file=sys.stderr)
        return None
    return latex.strip().strip('$').strip() if isinstance(latex, str) else None

async def _gamma_lab_execute(source):
    global _gamma_lab_active_images
    stdout_buffer = io.StringIO()
    stderr_buffer = io.StringIO()
    previous_stdout, previous_stderr = sys.stdout, sys.stderr
    sys.stdout, sys.stderr = stdout_buffer, stderr_buffer
    captured_images = []
    _gamma_lab_active_images = captured_images
    result = {
        'stdout': '',
        'stderr': '',
        'valueText': None,
        'valueHtml': None,
        'valueLatex': None,
        'imagesPngBase64': captured_images,
        'error': None,
    }

    try:
        _gamma_lab_ensure_cjk_fallback()
        _gamma_lab_install_show_hook()
        value = await eval_code_async(source, globals=_gamma_lab_globals, filename='<cell>')
        _gamma_lab_install_show_hook()
        if value is not None:
            if hasattr(value, 'to_html') and hasattr(value, 'columns'):
                try:
                    result['valueHtml'] = value.to_html(
                        max_rows=20,
                        max_cols=12,
                        classes='code-lab-dataframe',
                    )
                except Exception:
                    traceback.print_exc(file=sys.stderr)
                    result['valueText'] = repr(value)
            else:
                latex = _gamma_lab_latex(value)
                if latex:
                    result['valueLatex'] = latex
                else:
                    result['valueText'] = repr(value)

        _gamma_lab_capture_open_figures(captured_images)
    except Exception:
        result['error'] = traceback.format_exc()
    finally:
        _gamma_lab_active_images = None
        pyplot_module = sys.modules.get('matplotlib.pyplot')
        if pyplot_module is not None:
            pyplot_module.close('all')
        sys.stdout, sys.stderr = previous_stdout, previous_stderr
        result['stdout'] = stdout_buffer.getvalue()
        result['stderr'] = stderr_buffer.getvalue()

    return result
`

const requireString = (value: unknown): string => (typeof value === 'string' ? value : '')

const optionalString = (value: unknown): string | null => (typeof value === 'string' ? value : null)

const stringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

export const normalizePythonResult = (value: unknown): PythonResult => {
  const record =
    value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return {
    stdout: requireString(record.stdout),
    stderr: requireString(record.stderr),
    valueText: optionalString(record.valueText),
    valueHtml: optionalString(record.valueHtml),
    valueLatex: optionalString(record.valueLatex),
    imagesPngBase64: stringArray(record.imagesPngBase64),
    error: optionalString(record.error),
  }
}

export const pythonResultToOutputs = (result: PythonResult): CodeLabOutput[] => {
  const outputs: CodeLabOutput[] = []
  if (result.stdout) outputs.push({ kind: 'stdout', text: result.stdout })
  if (result.stderr) outputs.push({ kind: 'stderr', text: result.stderr })
  if (result.valueText) outputs.push({ kind: 'text', text: result.valueText })
  if (result.valueHtml) outputs.push({ kind: 'html', html: result.valueHtml })
  if (result.valueLatex) outputs.push({ kind: 'latex', latex: result.valueLatex })
  for (const base64 of result.imagesPngBase64) {
    outputs.push({ kind: 'image', mediaType: 'image/png', base64 })
  }
  return outputs
}

const ensureMatplotlibCjkFont = async (
  runtime: Pyodide,
  progress: RuntimeProgress,
): Promise<void> => {
  if (cjkFontRegistration) return cjkFontRegistration
  if (!runtime.runPython('_gamma_lab_has_matplotlib()')) return

  cjkFontRegistration = (async () => {
    progress('Loading CJK font for charts…')
    const url = new URL(cjkFontUrl, self.location.href)
    const response = await fetch(url)
    if (!response.ok) throw new Error(`HTTP ${response.status} loading ${url.pathname}`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    runtime.FS.mkdirTree(cjkFontDir)
    runtime.FS.writeFile(cjkFontPath, bytes)
    runtime.runPython(`_gamma_lab_register_cjk_font(${JSON.stringify(cjkFontPath)})`)
  })()

  try {
    await cjkFontRegistration
  } catch (error) {
    cjkFontRegistration = null
    console.warn('Unable to load CJK font for matplotlib', error)
  }
}

const executePython = async (runtime: Pyodide, source: string): Promise<PyProxy> => {
  const execute = runtime.globals.get('_gamma_lab_execute') as PythonExecutor
  try {
    return await execute(source)
  } finally {
    execute.destroy()
  }
}

const initialize = async (progress: RuntimeProgress): Promise<Pyodide> => {
  if (pyodide) return pyodide
  if (initialization) return initialization

  initialization = (async () => {
    progress('Downloading Python runtime…')
    const module = (await import(
      /* @vite-ignore */ `${pyodideBaseUrl}pyodide.mjs`
    )) as PyodideModule
    progress('Initializing Pyodide…')
    const runtime = await module.loadPyodide({ indexURL: pyodideBaseUrl })
    runtime.runPython("import os; os.environ['MPLBACKEND'] = 'AGG'")
    runtime.runPython(pythonExecutor)
    pyodide = runtime
    return runtime
  })()

  try {
    return await initialization
  } catch (error) {
    initialization = null
    throw error
  }
}

const runPython = async (
  source: string,
  progress: RuntimeProgress,
): Promise<CodeLabExecutionResult> => {
  const runtime = await initialize(progress)
  progress('Resolving Python packages…')
  try {
    await runtime.loadPackagesFromImports(source, { messageCallback: progress })
  } catch (error) {
    console.error('Pyodide could not preload one or more imported packages', error)
  }

  await ensureMatplotlibCjkFont(runtime, progress)

  progress('Running Python…', 'running')
  const proxy = await executePython(runtime, source)
  let rawResult: unknown
  try {
    rawResult = proxy.toJs({ dict_converter: Object.fromEntries })
  } finally {
    proxy.destroy()
  }

  const result = normalizePythonResult(rawResult)
  return { outputs: pythonResultToOutputs(result), error: result.error }
}

export const pythonRuntime: LanguageRuntime = { run: runPython }
