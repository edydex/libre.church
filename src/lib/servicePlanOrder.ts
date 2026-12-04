// The order of service for the church app, read from a "Plan a service" document (the SyncShow
// project behind the slides): one line per top-level part — a song, a reading, the sermon, or
// anything else — without slide content, pictures or presentation settings.

export type OrderLine = {
  kind: 'song' | 'scripture' | 'sermon' | 'other'
  title: string
  /** For a song: the song library entry it was added from (its slug), when known. */
  songSlug?: string | null
}

type Item = { id?: string; kind?: string; title?: string; childIds?: string[]; operatorNotes?: string }
type Project = { items?: Record<string, Item>; rootItemIds?: string[] }

/** "From Community song all-hail-the-power-of-jesus-name v1." → "all-hail-the-power-of-jesus-name" */
export function songSlugFromNotes(notes: unknown) {
  const match = /From Community song ([a-z0-9][a-z0-9-]{0,199}) v\d+/i.exec(String(notes || ''))
  return match ? match[1].toLowerCase() : null
}

const clean = (value: unknown) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 200)

/** The parts of a service in order. Empty when the document has no recognisable parts. */
export function serviceOrder(source: unknown): OrderLine[] {
  let project: Project | undefined
  try {
    const parsed = typeof source === 'string' ? JSON.parse(source) : source
    project = (parsed as { project?: Project } | undefined)?.project
  } catch { return [] }
  const items = project?.items || {}
  const lines: OrderLine[] = []
  const descendants = (item: Item, depth = 0): Item[] => depth > 4 ? [] : (item.childIds || [])
    .map(id => items[id]).filter((child): child is Item => Boolean(child))
    .flatMap(child => [child, ...descendants(child, depth + 1)])
  for (const id of project?.rootItemIds || []) {
    const item = items[id]
    if (!item) continue
    const inside = [item, ...descendants(item)]
    const song = inside.find(part => part.kind === 'song')
    if (song) { lines.push({ kind: 'song', title: clean(song.title || item.title), songSlug: songSlugFromNotes(song.operatorNotes) }); continue }
    const kinds = new Set(inside.map(part => part.kind))
    const title = clean(item.title)
    if (item.kind === 'group' && /^sermon title$/i.test(title)) {
      // The sermon's own title is its first slide; "Sermon title" is only the group's placeholder name.
      const first = inside.find(part => part !== item && part.kind === 'sermon' && clean(part.title))
      lines.push({ kind: 'sermon', title: clean(first?.title) || 'Sermon' })
    } else if (kinds.has('bible') || (item.kind === 'group' && / · /.test(title))) {
      lines.push({ kind: 'scripture', title: title.split(' · ')[0] })
    } else if (title && item.kind !== 'blank') {
      lines.push({ kind: 'other', title })
    }
  }
  return lines
}
