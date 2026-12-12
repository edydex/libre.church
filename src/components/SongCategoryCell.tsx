import type { DefaultCellComponentProps } from 'payload'

/** A song's categories in the library list, as words rather than a list in brackets. */
export default function SongCategoryCell({ cellData }: DefaultCellComponentProps) {
  const names = Array.isArray(cellData) ? cellData.filter((name): name is string => typeof name === 'string') : []
  return <span>{names.join(', ')}</span>
}
