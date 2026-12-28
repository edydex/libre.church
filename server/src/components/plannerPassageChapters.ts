import bibleRange from '../../packages/service-core/node/services/sermon/BibleRange.js'
import formatting from '../../packages/service-core/node/services/project/SlideFormatting.js'

export type ChapterVerses = { chapter: number; startVerse: number; endVerse: number }
/** As many verses as one passage can list (and one request can return). */
export const PASSAGE_MAX_VERSES = 200

/**
 * A passage as the verses it takes from each chapter: Romans 11:33–12:2 is 11:33–36 and 12:1–2, and
 * a chapter in between is whole. The Bible is looked up a chapter at a time; the slides run straight
 * on from one chapter into the next. `problem` says why it can't be used.
 */
export function passageChapters(passage: { book: string; startChapter: number; startVerse: number; endChapter: number; endVerse: number }): { chapters: ChapterVerses[]; problem: string } {
  const { book, startChapter, startVerse, endChapter, endVerse } = passage
  if (endChapter === startChapter) return { chapters: [{ chapter: startChapter, startVerse, endVerse }], problem: '' }
  const chapters: ChapterVerses[] = []
  const refuse = (problem: string) => ({ chapters: [], problem })
  if (endChapter < startChapter) return refuse('The end must follow the start of the passage.')
  const has = (chapter: number, verses: number) => `${book} ${chapter} has ${verses} ${verses === 1 ? 'verse' : 'verses'}.`
  let total = 0
  for (let chapter = startChapter; chapter <= endChapter; chapter++) {
    const last = bibleRange.canonicalBibleChapterVerseMaximum(book, chapter)
    if (!last) return refuse('Choose a book, a chapter and the verses.')
    const from = chapter === startChapter ? startVerse : 1, to = chapter === endChapter ? endVerse : last
    if (from > last || to > last) return refuse(has(chapter, last))
    chapters.push({ chapter, startVerse: from, endVerse: to })
    total += to - from + 1
    if (total > PASSAGE_MAX_VERSES) return refuse(`Choose up to ${PASSAGE_MAX_VERSES} verses at a time.`)
  }
  return { chapters, problem: '' }
}

/** The chapter of each verse on a Bible slide. A slide lists only verse numbers; they start again
 * where the next chapter begins (35, 36, 1, 2 from Romans 11 is 11:35-36 and 12:1-2). */
export function verseChapters(startChapter: number, numbers: number[]): number[] {
  let chapter = startChapter
  return numbers.map((number, index) => (index && number <= numbers[index - 1] ? ++chapter : chapter))
}

/** "Romans 11:35–12:2" for those verses, or "John 8:31–32,44" within one chapter. */
export function versesReference(book: string, startChapter: number, numbers: number[]): string {
  const last = verseChapters(startChapter, numbers).at(-1)
  return last === startChapter ? `${book} ${startChapter}:${formatting.verseSelectionLabel(numbers)}`
    : `${book} ${startChapter}:${numbers[0]}–${last}:${numbers.at(-1)}`
}

/** A slide's place in the Bible, from the verses it holds. */
export function versesRange(bookId: string, startChapter: number, numbers: number[]) {
  return { bookId, start: { chapter: startChapter, verse: numbers[0] },
    end: { chapter: verseChapters(startChapter, numbers).at(-1)!, verse: numbers.at(-1)! } }
}

/** Whether one Bible slide's verses come right after another's in the same passage: later in the
 * chapter, or from the start of the next chapter when the first one reached the end of its own. */
export function continuesPassage(previous: any, next: any): boolean {
  const from = previous.range.end, to = next.range.start
  if (previous.range.bookId !== next.range.bookId) return false
  if (to.chapter === from.chapter) return to.verse > from.verse
  return to.chapter === from.chapter + 1 && to.verse === 1
    && from.verse === bibleRange.canonicalBibleChapterVerseMaximum(previous.range.bookId, from.chapter)
}

/** The looked-up verses of each chapter as one passage: "Romans 11:33-36" and "Romans 12:1-2" are
 * "Romans 11:33-12:2" (written with their own dash). */
export function joinChapters(found: any[]): any {
  if (found.length === 1) return found[0]
  const first = found[0], last = found.at(-1)
  const whole = (start: string, end: string) => {
    const from = /^(.+?\s+\d+:\d+)/.exec(start), to = /\s(\d+):(?:.*\D)?(\d+)$/.exec(end)
    return from && to ? `${from[1]}${/\d([-–])\d/.exec(`${start} ${end}`)?.[1] || '-'}${to[1]}:${to[2]}` : start
  }
  const passagesByChannel = Object.fromEntries(Object.keys(first.passagesByChannel).map(channel => {
    const parts = found.map(part => part.passagesByChannel[channel])
    parts.forEach((part, index) => {
      const { start, end } = found[index].range
      if (part?.translationId !== parts[0].translationId || part.verses.length !== end.verse - start.verse + 1
        || part.verses.some((verse: any, at: number) => verse.number !== start.verse + at)) {
        throw new Error('The Bible source did not return every selected verse. Nothing was changed.')
      }
    })
    const { contentSha256: _hash, ...passage } = parts[0]
    return [channel, { ...passage, reference: whole(parts[0].reference, parts.at(-1).reference), verses: parts.flatMap(part => part.verses) }]
  }))
  const sources = Object.fromEntries(Object.keys(first.sources || {}).map(language =>
    [language, [...new Set(found.map(part => part.sources[language]))].join(' ')]))
  return { ...first, title: whole(first.title, last.title), range: { ...first.range, end: last.range.end }, passagesByChannel, sources }
}
