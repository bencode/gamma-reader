import type { TextReaderProps } from '../text-reader'
import { MarkdownReader } from './index'
import { useMarkdownAppearance } from './markdown-appearance'

export const StandardMarkdownReader = (props: TextReaderProps) => {
  const appearance = useMarkdownAppearance()
  return <MarkdownReader {...props} appearance={appearance} />
}
