import { describe, expect, test } from 'vitest'
import { isDark, lineRuns, wordAt } from './marks.js'

// Two lines of three words each, in slide units.
const boxes = [
  { x: 100, y: 100, w: 80, h: 50 }, { x: 200, y: 100, w: 60, h: 50 }, { x: 280, y: 100, w: 90, h: 50 },
  { x: 100, y: 170, w: 70, h: 50 }, { x: 190, y: 170, w: 50, h: 50 }, { x: 260, y: 170, w: 100, h: 50 },
]

describe('marks belong to words', () => {
  test('a point finds the word under it, or the nearest within reach', () => {
    expect(wordAt(boxes, { x: 220, y: 120 })).toBe(1)
    expect(wordAt(boxes, { x: 195, y: 120 })).toBe(1)
    expect(wordAt(boxes, { x: 300, y: 200 })).toBe(5)
    expect(wordAt(boxes, { x: 900, y: 900 })).toBe(-1)
  })
  test('a range across lines splits into one box per line, in either direction', () => {
    expect(lineRuns(boxes, 1, 4)).toEqual([{ x: 200, y: 100, w: 170, h: 50 }, { x: 100, y: 170, w: 140, h: 50 }])
    expect(lineRuns(boxes, 4, 1)).toEqual(lineRuns(boxes, 1, 4))
    expect(lineRuns(boxes, 2, 2)).toEqual([{ x: 280, y: 100, w: 90, h: 50 }])
  })
  test('dark slides colour the words; light ones get a band', () => {
    expect(isDark('#000000')).toBe(true)
    expect(isDark('#0a0a15')).toBe(true)
    expect(isDark('#ffffff')).toBe(false)
  })
})
