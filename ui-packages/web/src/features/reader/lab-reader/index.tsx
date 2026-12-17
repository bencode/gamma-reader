import type { MarkdownExtensions } from '../../../components/markdown'
import { MarkdownReader } from '../markdown-reader'
import { useMarkdownAppearance } from '../markdown-reader/markdown-appearance'
import type { TextReaderProps } from '../text-reader'
import { AddCell } from './add-cell'
import { LabCodeBlock } from './code-block'
import { useLabDocument } from './document-scope'
import { remarkLabCells } from './remark-lab-cells'
import { RunAll } from './run-all'
import styles from './style.module.scss'

const markdownOptions: MarkdownExtensions = {
  components: { pre: LabCodeBlock },
  remarkPlugins: [remarkLabCells],
}

export const LabReader = (props: TextReaderProps) => {
  const { model } = useLabDocument()
  const appearance = useMarkdownAppearance()
  return (
    <MarkdownReader
      {...props}
      content={model.source}
      markdownOptions={markdownOptions}
      appearance={appearance}
      controls={
        <div className={styles.controls}>
          <RunAll />
          <AddCell />
        </div>
      }
    />
  )
}
