import assert from 'node:assert/strict'
import test from 'node:test'
import { announceServiceSaved, cleanPlace, editingKey, joinEditing, leaveEditing, personKey, placeEditing, resetServiceEditing } from '../src/lib/serviceEditing.ts'

const listen = (tab: string) => {
  const heard: { name: string; data: any }[] = []
  return {
    heard,
    listener: {
      tab,
      send: (chunk: string) => {
        const name = /^event: (.+)$/m.exec(chunk)?.[1]
        const data = /^data: (.+)$/m.exec(chunk)?.[1]
        if (name && data) heard.push({ name, data: JSON.parse(data) })
      },
      close: () => {},
    },
    last: (name: string) => heard.filter(item => item.name === name).at(-1)?.data,
  }
}

test('editing together: who is here, where, what they type, and each save', () => {
  resetServiceEditing()
  const key = editingKey(7, 'service-1')
  const anna = listen('tab-anna-0001'), pavel = listen('tab-pavel-001')
  const annaWho = { tab: 'tab-anna-0001', person: personKey(1), name: 'Anna' }
  const pavelWho = { tab: 'tab-pavel-001', person: personKey(2), name: 'Pavel' }

  joinEditing(key, annaWho, anna.listener)
  assert.deepEqual(anna.last('hello'), { tab: 'tab-anna-0001', person: personKey(1) })
  joinEditing(key, pavelWho, pavel.listener)
  assert.deepEqual(anna.last('people').people.map((person: any) => person.name), ['Anna', 'Pavel'])

  // Pavel types on a slide: Anna sees where, and the words so far.
  placeEditing(key, pavelWho, cleanPlace({ rowId: 'row-3', itemId: 'item-3', index: 2, screen: 'english', field: 'item-3|english|body', typing: true,
    draft: { key: 'item-3|english|body', text: 'Grace and pe', spans: [{ start: 0, end: 5, weight: '700' }] } }))
  const pavelNow = anna.last('people').people.find((person: any) => person.name === 'Pavel')
  assert.equal(pavelNow.place.rowId, 'row-3')
  assert.equal(pavelNow.place.index, 2)
  assert.equal(pavelNow.place.typing, true)
  assert.equal(pavelNow.place.draft.text, 'Grace and pe')
  assert.equal(pavelNow.place.draft.spans.length, 1)

  // A save reaches both, with who saved it and its request.
  announceServiceSaved(7, 'service-1', { revision: 'abc', syncVersion: 4, savedBy: 'Pavel', requestId: 'manager-service-r1' })
  assert.deepEqual(anna.last('saved'), { revision: 'abc', syncVersion: 4, savedBy: 'Pavel', requestId: 'manager-service-r1' })
  assert.equal(pavel.last('saved').revision, 'abc')
  // Another church's service with the same id hears nothing of it.
  const other = listen('tab-other-001')
  joinEditing(editingKey(8, 'service-1'), { tab: 'tab-other-001', person: personKey(3), name: 'Other' }, other.listener)
  announceServiceSaved(7, 'service-1', { revision: 'def', syncVersion: 5, savedBy: 'Pavel', requestId: 'x' })
  assert.equal(other.last('saved'), undefined)

  // Pavel closes the service: Anna sees only herself.
  leaveEditing(key, pavel.listener)
  assert.deepEqual(anna.last('people').people.map((person: any) => person.name), ['Anna'])
  resetServiceEditing()
})

test('a place is only what it is made of, within bounds', () => {
  assert.equal(cleanPlace(null), null)
  assert.equal(cleanPlace([1, 2]), null)
  const place = cleanPlace({ rowId: 'r', itemId: 5, index: -1, screen: 'x'.repeat(200), typing: 'yes', extra: 'dropped', draft: { key: 'k', text: 'y'.repeat(9000) } })!
  assert.equal(place.itemId, null)
  assert.equal(place.index, null)
  assert.equal(place.screen!.length, 80)
  assert.equal(place.typing, false)
  assert.equal(place.draft, null)
  assert.equal('extra' in place, false)
  const spans = Array.from({ length: 2000 }, (_, index) => ({ start: index, end: index + 1, weight: '700' }))
  assert.equal(cleanPlace({ draft: { key: 'k', text: 'ok', spans } })!.draft!.spans, null)
})
