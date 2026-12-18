import type { CollectionBeforeChangeHook, CollectionBeforeOperationHook } from 'payload'

// A song's categories ("Category" in the forms): who sings it. Each church names its own; these
// four are offered from the start. Songs saved before categories had the first three in lowercase.
export const SONG_CATEGORIES = ['Communal', 'Choir', 'Solo', 'Youth'] as const
export const MAX_SONG_CATEGORIES = 8
export const MAX_SONG_CATEGORY_LENGTH = 40

const tidy = (name: string) => name.replace(/\s+/g, ' ').trim()

/** The categories as stored: tidied, a starting one in its usual spelling, each once. */
export function normalizeSongTags(value: unknown): string[] {
  const seen = new Set<string>()
  const names: string[] = []
  for (const raw of Array.isArray(value) ? value : []) {
    if (typeof raw !== 'string') continue
    const typed = tidy(raw)
    const name = SONG_CATEGORIES.find(known => known.toLocaleLowerCase() === typed.toLocaleLowerCase()) ?? typed
    const key = name.toLocaleLowerCase()
    if (!name || seen.has(key)) continue
    seen.add(key)
    names.push(name)
  }
  return names
}

export function validateSongTags(value: unknown): true | string {
  if (value == null) return true
  if (!Array.isArray(value) || value.some(name => typeof name !== 'string')) return 'Choose categories by name.'
  if (normalizeSongTags(value).length > MAX_SONG_CATEGORIES) return `A song can have at most ${MAX_SONG_CATEGORIES} categories.`
  if (value.some(name => tidy(name).length > MAX_SONG_CATEGORY_LENGTH)) return `Keep a category's name to ${MAX_SONG_CATEGORY_LENGTH} characters.`
  return true
}

export const prepareSongTags: CollectionBeforeChangeHook = ({ data, originalDoc }) => {
  const tags = normalizeSongTags(data.tags ?? originalDoc?.tags)
  return { ...data, tags, tagSortKey: tags.map(name => name.toLocaleLowerCase()).join(',') || '~' }
}

export const sortSongLibrary: CollectionBeforeOperationHook = ({ args, operation }) => {
  if (operation !== 'read') return args
  const request = args as typeof args & { sort?: string | string[] }
  const sort = Array.isArray(request.sort) ? request.sort : request.sort ? request.sort.split(',') : ['title']
  const fields = sort.map(field => field === 'tags' ? 'tagSortKey' : field === '-tags' ? '-tagSortKey' : field)
  if (!fields.some(field => field.replace(/^-/, '') === 'title')) fields.push('title')
  if (!fields.some(field => field.replace(/^-/, '') === 'id')) fields.push('id')
  request.sort = fields
  return args
}
