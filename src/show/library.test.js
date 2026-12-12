import { describe, expect, test } from 'vitest'
import { slideCount, songForm, songRecord } from './library.js'

describe('the song form', () => {
  test('a stored song becomes a form, and only what changed is sent back', () => {
    const song = { id: 7, title: 'Morning Light', russianTitle: 'Утренний свет', lyrics: 'One\n\nTwo', authors: ['A. Writer', 'B. Translator'], tempo: 96, tags: ['choir'], songbookVisibility: 'members' }
    const form = songForm(song)
    expect(form).toMatchObject({ authors: 'A. Writer, B. Translator', tempo: '96', tags: ['choir'], defaultSongLanguage: 'ru', alternateTitles: '' })
    expect(songRecord(form, song)).toEqual({})
    const changed = { ...form, lyrics: 'One\n\nTwo\n\nThree', authors: 'A. Writer', title: '  Morning Light  ' }
    expect(songRecord(changed, song)).toEqual({ lyrics: 'One\n\nTwo\n\nThree', authors: ['A. Writer'] })
  })

  test('a new song sends every field, with lists and numbers as the server keeps them', () => {
    const record = songRecord({ ...songForm(), title: 'New', authors: 'One, Two\nThree', tempo: '' })
    expect(record).toMatchObject({ title: 'New', authors: ['One', 'Two', 'Three'], tempo: null, songbookVisibility: 'members', tags: [] })
  })

  test('blank lines separate slides', () => {
    expect(slideCount('Verse one\nline two\n\nChorus\nSing\n\n\nChorus')).toBe(3)
    expect(slideCount('')).toBe(0)
  })
})
