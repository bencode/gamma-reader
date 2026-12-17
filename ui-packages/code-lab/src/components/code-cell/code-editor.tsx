import { indentWithTab } from '@codemirror/commands'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { Compartment, EditorState, Prec } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { basicSetup } from 'codemirror'
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import type { CodeLabLanguage } from '../../types'
import { loadLanguageExtension } from './language-extension'

const codeLabHighlightStyle = HighlightStyle.define([
  {
    tag: [tags.comment, tags.quote],
    color: 'var(--code-lab-hl-comment, oklch(0.46 0.02 250))',
    fontStyle: 'italic',
  },
  {
    tag: [tags.keyword, tags.operatorKeyword, tags.definitionKeyword, tags.controlKeyword],
    color: 'var(--code-lab-hl-keyword, oklch(0.43 0.15 325))',
  },
  {
    tag: [tags.string, tags.special(tags.string), tags.regexp, tags.escape],
    color: 'var(--code-lab-hl-string, oklch(0.4 0.08 155))',
  },
  {
    tag: [tags.number, tags.bool, tags.null, tags.atom, tags.self, tags.typeName, tags.className],
    color: 'var(--code-lab-hl-number, oklch(0.43 0.11 65))',
  },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.definition(tags.variableName),
      tags.labelName,
      tags.tagName,
    ],
    color: 'var(--code-lab-hl-title, oklch(0.44 0.12 255))',
  },
  {
    tag: [tags.variableName, tags.propertyName, tags.attributeName],
    color: 'var(--code-lab-hl-variable, oklch(0.4 0.1 205))',
  },
  {
    tag: [tags.meta, tags.operator, tags.punctuation, tags.bracket],
    color: 'var(--code-lab-hl-meta, oklch(0.42 0.035 285))',
  },
  {
    tag: [tags.invalid, tags.deleted],
    color: 'var(--code-lab-hl-invalid, oklch(0.48 0.16 25))',
  },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: '600' },
  { tag: tags.link, textDecoration: 'underline' },
])

const codeLabEditorTheme = EditorView.theme({
  '&': {
    color: 'var(--code-lab-text, #292827)',
  },
  '.cm-content': {
    caretColor: 'var(--code-lab-text, #292827)',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--code-lab-text, #292827)',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    {
      backgroundColor: 'var(--code-lab-selection, rgb(150 52 107 / 16%))',
    },
  '&.cm-focused .cm-matchingBracket, .cm-matchingBracket': {
    backgroundColor: 'var(--code-lab-selection, rgb(150 52 107 / 16%))',
    outline: '1px solid var(--code-lab-border, rgb(41 40 39 / 15%))',
  },
})

type CodeEditorProps = {
  language: CodeLabLanguage
  source: string
  readOnly: boolean
  onChange(source: string): void
  onRun(): void
  onRunAndAdvance(): void
}

const synchronize = (view: EditorView, source: string, applyingExternal: { current: boolean }) => {
  const previous = view.state.doc.toString()
  if (previous === source) return
  let from = 0
  while (from < previous.length && from < source.length && previous[from] === source[from]) from++
  let to = previous.length
  let end = source.length
  while (to > from && end > from && previous[to - 1] === source[end - 1]) {
    to--
    end--
  }
  applyingExternal.current = true
  try {
    view.dispatch({ changes: { from, to, insert: source.slice(from, end) } })
  } finally {
    applyingExternal.current = false
  }
}

export const CodeEditor = ({
  language,
  source,
  readOnly,
  onChange,
  onRun,
  onRunAndAdvance,
}: CodeEditorProps) => {
  const rootRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<EditorView | null>(null)
  const languageCompartment = useRef(new Compartment())
  const editableCompartment = useRef(new Compartment())
  const sourceRef = useRef(source)
  const readOnlyRef = useRef(readOnly)
  const changeRef = useRef(onChange)
  const runRef = useRef(onRun)
  const advanceRef = useRef(onRunAndAdvance)
  const retained = useRef<EditorState | null>(null)
  const scroll = useRef<ReturnType<EditorView['scrollSnapshot']> | null>(null)
  const restoringScroll = useRef(true)
  const applyingExternal = useRef(false)

  useLayoutEffect(() => {
    sourceRef.current = source
    readOnlyRef.current = readOnly
    changeRef.current = onChange
    runRef.current = onRun
    advanceRef.current = onRunAndAdvance
  }, [source, readOnly, onChange, onRun, onRunAndAdvance])

  const restoreScroll = useCallback(() => {
    const view = editorRef.current
    if (!restoringScroll.current || !view?.scrollDOM.clientWidth || !view.scrollDOM.clientHeight)
      return
    restoringScroll.current = false
    if (scroll.current) view.dispatch({ effects: scroll.current })
    view.requestMeasure()
  }, [])

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    restoringScroll.current = true
    const editor = new EditorView({
      parent: root,
      scrollTo: scroll.current ?? undefined,
      state:
        retained.current ??
        EditorState.create({
          doc: sourceRef.current,
          extensions: [
            basicSetup,
            codeLabEditorTheme,
            syntaxHighlighting(codeLabHighlightStyle),
            // basicSetup leaves Tab to move focus; Escape then Tab still leaves the editor.
            keymap.of([indentWithTab]),
            EditorView.contentAttributes.of({ 'aria-label': 'Code' }),
            languageCompartment.current.of([]),
            editableCompartment.current.of([
              EditorState.readOnly.of(readOnlyRef.current),
              EditorView.editable.of(!readOnlyRef.current),
            ]),
            // Ahead of the default keymap, which binds Mod-Enter to inserting a blank line.
            Prec.highest(
              keymap.of([
                {
                  key: 'Mod-Enter',
                  run: () => {
                    runRef.current()
                    return true
                  },
                },
                {
                  key: 'Shift-Enter',
                  run: () => {
                    advanceRef.current()
                    return true
                  },
                },
              ]),
            ),
            EditorView.updateListener.of(update => {
              if (!update.docChanged) return
              scroll.current = scroll.current?.map(update.changes) ?? null
              if (!applyingExternal.current) changeRef.current(update.state.doc.toString())
            }),
          ],
        }),
    })
    editorRef.current = editor
    synchronize(editor, sourceRef.current, applyingExternal)
    const recordScroll = () => {
      if (!restoringScroll.current && editor.scrollDOM.clientWidth && editor.scrollDOM.clientHeight)
        scroll.current = editor.scrollSnapshot()
    }
    const observer = new ResizeObserver(restoreScroll)
    observer.observe(editor.scrollDOM)
    editor.scrollDOM.addEventListener('scroll', recordScroll)
    return () => {
      observer.disconnect()
      editor.scrollDOM.removeEventListener('scroll', recordScroll)
      retained.current = editor.state
      editor.destroy()
      editorRef.current = null
    }
  }, [restoreScroll])

  useEffect(() => {
    const editor = editorRef.current
    if (editor) synchronize(editor, source, applyingExternal)
  }, [source])

  useEffect(() => {
    editorRef.current?.dispatch({
      effects: editableCompartment.current.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    })
  }, [readOnly])

  useEffect(() => {
    let current = true
    void loadLanguageExtension(language)
      .then(extension => {
        if (current)
          editorRef.current?.dispatch({
            effects: languageCompartment.current.reconfigure(extension),
          })
      })
      .catch(error => console.error(`Unable to load ${language} syntax highlighting`, error))
    return () => {
      current = false
    }
  }, [language])

  return <div ref={rootRef} />
}
