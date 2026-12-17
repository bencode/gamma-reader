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

export type PythonImage = Readonly<{
  base64: string
  width?: number
}>

export type PythonResult = {
  stdout: string
  stderr: string
  valueText: string | null
  valueHtml: string | null
  valueLatex: string | null
  valueSvg: string | null
  valueImage: PythonImage | null
  imagesPng: PythonImage[]
  error: string | null
}

let pyodide: Pyodide | null = null
let initialization: Promise<Pyodide> | null = null
let cjkFontRegistration: Promise<void> | null = null

const pythonExecutor = `
import base64
import importlib.util
import io
import math
import struct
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

def _gamma_lab_png_width(png_bytes, scale):
    if len(png_bytes) < 24 or png_bytes[:8] != b'\\x89PNG\\r\\n\\x1a\\n':
        return None
    pixel_width = struct.unpack('>I', png_bytes[16:20])[0]
    if pixel_width <= 0 or scale <= 0:
        return None
    return max(1, round(pixel_width / scale))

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
                save_dpi = max(float(figure.dpi or 100.0), 200.0)
                scale = save_dpi / 100.0
                figure.savefig(
                    buffer,
                    format='png',
                    bbox_inches='tight',
                    dpi=save_dpi,
                    facecolor=figure.get_facecolor(),
                )
                png_bytes = buffer.getvalue()
                entry = {'base64': base64.b64encode(png_bytes).decode('ascii')}
                width = _gamma_lab_png_width(png_bytes, scale)
                if width is not None:
                    entry['width'] = width
                captured.append(entry)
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

def _gamma_lab_unwrap_repr(raw):
    if isinstance(raw, tuple) and len(raw) == 2:
        return raw[0], raw[1] if isinstance(raw[1], dict) else None
    return raw, None

def _gamma_lab_positive_width(metadata):
    if not isinstance(metadata, dict):
        return None
    width = metadata.get('width')
    if isinstance(width, bool) or not isinstance(width, (int, float)):
        return None
    if not math.isfinite(width) or width <= 0:
        return None
    return max(1, round(width))

def _gamma_lab_call_repr(value, method_name):
    # Classes carry unbound _repr_*_ methods; only instances follow the Jupyter protocol.
    if isinstance(value, type):
        return None, None
    try:
        method = getattr(value, method_name, None)
        if not callable(method):
            return None, None
        raw = method()
    except Exception:
        traceback.print_exc(file=sys.stderr)
        return None, None
    if raw is None:
        return None, None
    return _gamma_lab_unwrap_repr(raw)

def _gamma_lab_normalize_png_str(raw):
    candidate = raw.strip()
    prefix = 'data:image/png;base64,'
    if candidate.lower().startswith(prefix):
        candidate = candidate[len(prefix):]
    compact = ''.join(candidate.split())
    if not compact:
        return None
    try:
        decoded = base64.b64decode(compact, validate=True)
    except Exception:
        return None
    return compact if len(decoded) > 0 else None

def _gamma_lab_assign_value(value, result):
    if not isinstance(value, type):
        try:
            is_dataframe = hasattr(value, 'to_html') and hasattr(value, 'columns')
        except Exception:
            traceback.print_exc(file=sys.stderr)
            is_dataframe = False
        if is_dataframe:
            try:
                html = value.to_html(
                    max_rows=20,
                    max_cols=12,
                    classes='code-lab-dataframe',
                )
                if isinstance(html, str) and html.strip():
                    result['valueHtml'] = html
                    return
            except Exception:
                traceback.print_exc(file=sys.stderr)

    svg, _svg_meta = _gamma_lab_call_repr(value, '_repr_svg_')
    if isinstance(svg, str) and svg.strip():
        result['valueSvg'] = svg
        return

    png, png_meta = _gamma_lab_call_repr(value, '_repr_png_')
    encoded_png = None
    if isinstance(png, (bytes, bytearray, memoryview)) and len(png) > 0:
        encoded_png = base64.b64encode(bytes(png)).decode('ascii')
    elif isinstance(png, str):
        encoded_png = _gamma_lab_normalize_png_str(png)
    if encoded_png:
        entry = {'base64': encoded_png}
        width = _gamma_lab_positive_width(png_meta)
        if width is not None:
            entry['width'] = width
        result['valueImage'] = entry
        return

    html, _html_meta = _gamma_lab_call_repr(value, '_repr_html_')
    if isinstance(html, str) and html.strip():
        result['valueHtml'] = html
        return

    latex, _latex_meta = _gamma_lab_call_repr(value, '_repr_latex_')
    if isinstance(latex, str):
        stripped = latex.strip().strip('$').strip()
        if stripped:
            result['valueLatex'] = stripped
            return

    result['valueText'] = repr(value)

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
        'valueSvg': None,
        'valueImage': None,
        'imagesPng': captured_images,
        'error': None,
    }

    try:
        _gamma_lab_ensure_cjk_fallback()
        _gamma_lab_install_show_hook()
        value = await eval_code_async(source, globals=_gamma_lab_globals, filename='<cell>')
        _gamma_lab_install_show_hook()
        if value is not None:
            _gamma_lab_assign_value(value, result)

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

const optionalString = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null

const normalizePythonImage = (value: unknown): PythonImage | null => {
  if (typeof value === 'string' && value.length > 0) return { base64: value }
  if (value === null || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (typeof record.base64 !== 'string' || record.base64.length === 0) return null
  const width =
    typeof record.width === 'number' && Number.isFinite(record.width) && record.width > 0
      ? Math.max(1, Math.round(record.width))
      : undefined
  return width !== undefined ? { base64: record.base64, width } : { base64: record.base64 }
}

const imageArray = (value: unknown): PythonImage[] =>
  Array.isArray(value)
    ? value.map(normalizePythonImage).filter((item): item is PythonImage => item !== null)
    : []

export const normalizePythonResult = (value: unknown): PythonResult => {
  const record =
    value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const rawImages = Array.isArray(record.imagesPng) ? record.imagesPng : record.imagesPngBase64
  return {
    stdout: requireString(record.stdout),
    stderr: requireString(record.stderr),
    valueText: optionalString(record.valueText),
    valueHtml: optionalString(record.valueHtml),
    valueLatex: optionalString(record.valueLatex),
    valueSvg: optionalString(record.valueSvg),
    valueImage: normalizePythonImage(record.valueImage),
    imagesPng: imageArray(rawImages),
    error: optionalString(record.error),
  }
}

const toImageOutput = (image: PythonImage): CodeLabOutput => ({
  kind: 'image',
  mediaType: 'image/png',
  base64: image.base64,
  ...(image.width !== undefined ? { width: image.width } : {}),
})

export const pythonResultToOutputs = (result: PythonResult): CodeLabOutput[] => {
  const outputs: CodeLabOutput[] = []
  if (result.stdout) outputs.push({ kind: 'stdout', text: result.stdout })
  if (result.stderr) outputs.push({ kind: 'stderr', text: result.stderr })
  if (result.valueText) outputs.push({ kind: 'text', text: result.valueText })
  if (result.valueHtml) outputs.push({ kind: 'html', html: result.valueHtml })
  if (result.valueLatex) outputs.push({ kind: 'latex', latex: result.valueLatex })
  if (result.valueSvg) outputs.push({ kind: 'svg', svg: result.valueSvg })
  if (result.valueImage) outputs.push(toImageOutput(result.valueImage))
  for (const image of result.imagesPng) {
    outputs.push(toImageOutput(image))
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
