// The church's media library: every picture and video its services and sermons have shown, found in
// their documents, with what planners kept at the top, renamed, hid, or uploaded to keep for later.
// A slide that shows each language its own picture (welcome-en, welcome-ru) is one item: a pair.

export type MediaRecord = {
  id: string
  kind: 'image' | 'video'
  mediaType: string
  size: number
  sha256: string
  fileName?: string
  altText?: string
  [key: string]: unknown
}
/** What a planner set for one item, or a file uploaded to keep. */
export type MediaSetting = {
  key: string
  title?: string
  pinned?: boolean
  hidden?: boolean
  /** An uploaded file, kept before any service shows it (every screen shows the same file). */
  asset?: MediaRecord
  addedAt?: string
}
export type MediaItem = {
  key: string
  kind: 'image' | 'video'
  title: string
  /** By screen; a picture every screen shows alike has one record under each screen. */
  assets: Record<string, MediaRecord>
  uses: number
  lastUsed: string | null
  service: { syncId: string, title: string, date: string | null } | null
  pinned: boolean
  uploaded: boolean
}
export type MediaDocument = { syncId: string, title: string, date: string | null, project: any }

export const MAX_MEDIA_SETTINGS = 1000

// Names a slide gets by itself, which say nothing about the picture.
const GENERIC = /^(sermon title|picture|video|image|quote \/ text|other|blank)$/i
const stem = (record: MediaRecord | undefined) => String(record?.altText || record?.fileName || '').replace(/\.[a-z0-9]{2,4}$/i, '').trim()

/** The screens a picture is chosen for: not the singers' and stream copy ("media"), which follows a language. */
const screensOf = (project: any): string[] => (project.channelIds || []).filter((id: string) => id !== 'media')

/**
 * One picture, or a pair: the same file everywhere is keyed by its file; different files by screen
 * are keyed by screen and file ("english=sha256:…|russian=sha256:…").
 */
export function mediaKey(assets: Record<string, string>, screens: string[]): string | null {
  const shown = screens.filter(screen => assets[screen])
  const files = [...new Set(shown.map(screen => assets[screen]))]
  if (files.length <= 1) return files[0] || Object.values(assets)[0] || null
  return shown.map(screen => `${screen}=${assets[screen]}`).join('|')
}

/** Each picture or video a service's slides show, by screen, named as its slide names it. */
export function mediaUses(project: any): Array<{ key: string, assets: Record<string, string>, name: string }> {
  const uses: Array<{ key: string, assets: Record<string, string>, name: string }> = []
  const everywhere = (assetId: string) => Object.fromEntries((project.channelIds || []).map((channel: string) => [channel, assetId]))
  const add = (assets: Record<string, string>, name: string) => {
    const known = Object.fromEntries(Object.entries(assets).filter(([, id]) => id && project.assets?.[id]))
    const key = mediaKey(known, screensOf(project))
    if (key) uses.push({ key, assets: known, name: String(name || '') })
  }
  for (const item of Object.values(project.items || {}) as any[]) {
    if (item.kind === 'picture') add(item.assetIdsByChannel || everywhere(item.assetId), item.title)
    else if (item.kind === 'video' && item.assetId) add(everywhere(item.assetId), item.title)
    // A picture behind a title is named by the title as the first screen shows it (its name is the language typed last).
    if (item.backgroundAssetIdsByChannel || item.backgroundAssetId)
      add(item.backgroundAssetIdsByChannel || everywhere(item.backgroundAssetId), item.titlesByChannel?.[screensOf(project)[0]]?.trim() || item.title)
    // A free-form slide's pictures, matched across screens by the object each one is.
    const objects = new Map<string, { assets: Record<string, string>, name: string }>()
    for (const [channel, list] of Object.entries(item.objectsByChannel || {}) as Array<[string, any[]]>)
      for (const object of list || []) if (object?.type === 'image' && object.assetId) {
        const entry = objects.get(object.id) || { assets: {} as Record<string, string>, name: object.altText || '' }
        entry.assets[channel] = object.assetId
        objects.set(object.id, entry)
      }
    for (const { assets, name } of objects.values()) add(assets, name)
  }
  return uses
}

/** What to call an item: the name its slide was given, else what its files share ("welcome" for welcome-en and welcome-ru). */
export function mediaName(name: string, records: MediaRecord[]): string {
  const stems = [...new Set(records.map(stem).filter(Boolean))]
  const given = name.trim()
  if (given && !GENERIC.test(given) && !stems.includes(given)) return given.slice(0, 200)
  if (stems.length > 1) {
    let shared = stems[0]
    for (const other of stems.slice(1)) while (shared && !other.startsWith(shared)) shared = shared.slice(0, -1)
    shared = shared.replace(/[\s_.-]+$/, '')
    if (shared.length >= 3) return shared
  }
  return (stems[0] || (records[0]?.kind === 'video' ? 'Video' : 'Picture')).slice(0, 200)
}

/**
 * The library: each item once, from its newest use (the services newest first), counted once per
 * service that shows it; then the files uploaded to keep. Planners' settings name, pin and hide
 * them. Kept at the top first (in the order they were pinned), then files not used yet, then by
 * the date they were last shown.
 */
export function collectMedia(documents: MediaDocument[], settings: MediaSetting[] = []): { items: MediaItem[], hidden: MediaItem[] } {
  const found = new Map<string, MediaItem>()
  const newest = [...documents].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
  for (const document of newest) {
    const counted = new Set<string>()
    for (const use of mediaUses(document.project)) {
      let item = found.get(use.key)
      if (!item) {
        const assets = Object.fromEntries(Object.entries(use.assets).map(([screen, id]) => [screen, document.project.assets[id]]))
        const records = Object.values(assets) as MediaRecord[]
        item = { key: use.key, kind: records[0]?.kind === 'video' ? 'video' : 'image', title: mediaName(use.name, records), assets, uses: 0,
          lastUsed: document.date, service: { syncId: document.syncId, title: document.title, date: document.date }, pinned: false, uploaded: false }
        found.set(use.key, item)
      }
      if (!counted.has(use.key)) { item.uses += 1; counted.add(use.key) }
    }
  }
  for (const setting of settings) if (setting.asset && !found.has(setting.key))
    found.set(setting.key, { key: setting.key, kind: setting.asset.kind === 'video' ? 'video' : 'image', title: mediaName('', [setting.asset]),
      assets: { '*': setting.asset }, uses: 0, lastUsed: null, service: null, pinned: false, uploaded: true })
  const order = new Map(settings.map((setting, index) => [setting.key, index]))
  const added = new Map(settings.map(setting => [setting.key, setting.addedAt || '']))
  const hidden: MediaItem[] = []
  const items = [...found.values()].filter(item => {
    const setting = settings.find(value => value.key === item.key)
    if (setting?.title) item.title = setting.title
    item.pinned = Boolean(setting?.pinned)
    if (setting?.hidden) { hidden.push(item); return false }
    return true
  })
  const rank = (item: MediaItem) => item.pinned ? 0 : item.uses ? 2 : 1
  items.sort((a, b) => rank(a) - rank(b)
    || (a.pinned ? (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0) : 0)
    || (!a.uses && !b.uses ? String(added.get(b.key)).localeCompare(String(added.get(a.key))) : 0)
    || String(b.lastUsed || '').localeCompare(String(a.lastUsed || '')))
  return { items, hidden }
}

/**
 * A planner's change to one item: a new name, kept at the top or not, hidden or shown, or a file
 * uploaded to keep. Answers the settings to store. Hiding a file nobody used yet lets it go;
 * `remove` forgets everything set for the item.
 */
export function changedMediaSettings(settings: MediaSetting[], change: { key: string, title?: string, pinned?: boolean, hidden?: boolean, asset?: MediaRecord, remove?: boolean }, now: string, used: boolean): MediaSetting[] {
  const others = settings.filter(setting => setting.key !== change.key)
  if (change.remove) return others
  const current = settings.find(setting => setting.key === change.key) || { key: change.key }
  const next: MediaSetting = { ...current }
  if (change.asset) { next.asset = change.asset; next.addedAt ||= now }
  if (change.title !== undefined) { if (change.title.trim()) next.title = change.title.trim().slice(0, 200); else delete next.title }
  // Kept at the top in the order they were pinned: pinning again moves it last.
  const pinning = change.pinned === true && !current.pinned
  if (change.pinned !== undefined) { if (change.pinned) next.pinned = true; else delete next.pinned }
  if (change.hidden !== undefined) { if (change.hidden) { next.hidden = true; delete next.pinned } else delete next.hidden }
  if (next.hidden && next.asset && !used) return others
  const kept = Object.keys(next).some(key => !['key', 'addedAt'].includes(key))
  if (!kept) return others
  if (pinning || !settings.includes(current)) return [...others, next]
  return settings.map(setting => setting === current ? next : setting)
}
