// Two people's changes to one service, combined. Each started from the same saved version (`base`):
// what only one of them changed keeps that change, slide by slide; where both changed the same
// slide (or the same detail of the service) differently, someone chooses whose to keep.

/** JSON with each object's keys in order, so two copies of the same thing compare equal. */
const canonical = value => JSON.stringify(value, (key, inner) => inner && typeof inner === 'object' && !Array.isArray(inner)
  ? Object.fromEntries(Object.keys(inner).sort().map(name => [name, inner[name]])) : inner)
const same = (a, b) => canonical(a) === canonical(b)
const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
// A slide's own content, without the order of what is in it (the lists are combined on their own).
const content = item => { if (!item) return item; const { childIds, ...rest } = item; return rest }

/**
 * One list (the service's order, or what a section holds) as both changed it: their removals and
 * additions put into this side's order. Something they added in place of what they removed goes
 * where that was here; anything else they added goes after the slide it follows on their side.
 */
export function mergeList(base = [], mine = [], theirs = []) {
  if (same(mine, base)) return [...theirs]
  if (same(theirs, base) || same(mine, theirs)) return [...mine]
  const removed = new Set(base.filter(id => !theirs.includes(id)))
  const out = [...mine]
  theirs.forEach((id, index) => {
    if (base.includes(id) || out.includes(id)) return
    const previous = theirs.slice(0, index).reverse().find(other => base.includes(other))
    const next = theirs.slice(index + 1).find(other => base.includes(other))
    const replaced = base.slice(previous ? base.indexOf(previous) + 1 : 0, next ? base.indexOf(next) : base.length).find(other => removed.has(other) && out.includes(other))
    const before = theirs.slice(0, index).reverse().find(other => out.includes(other))
    out.splice(replaced ? out.indexOf(replaced) : before ? out.indexOf(before) + 1 : 0, 0, id)
  })
  return out.filter(id => !removed.has(id))
}

/** Each key of a table (slides, resources) as only one side changed it; both, a clash, decided by `prefer`. */
function mergeTable(base = {}, mine = {}, theirs = {}, view, prefer, clashes, describe) {
  const out = {}
  for (const id of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    const was = view(base[id]), ours = view(mine[id]), others = view(theirs[id])
    let pick
    if (same(ours, was)) pick = 'theirs'
    else if (same(others, was) || same(ours, others)) pick = 'mine'
    else {
      const choice = prefer?.[id] || (typeof prefer === 'string' ? prefer : null)
      clashes.push(describe(id, mine[id], theirs[id]))
      pick = choice === 'mine' ? 'mine' : 'theirs'
    }
    const kept = pick === 'mine' ? mine[id] : theirs[id]
    if (kept !== undefined) out[id] = copy(kept)
  }
  return out
}

/** Where an item is listed: the service's order (null) or a section's id. */
function parentIn(project, id) {
  if (project?.rootItemIds?.includes(id)) return { parentId: null, list: project.rootItemIds }
  const group = Object.values(project?.items || {}).find(item => item?.childIds?.includes(id))
  return group ? { parentId: group.id, list: group.childIds } : null
}

/**
 * The service as both changed it, from the version both started from. Answers `{ project, clashes }`:
 * the combined service, and what both changed differently (`{ id, title, kind }`), which takes
 * `prefer`'s side for it ('mine' or 'theirs', for all or by id; theirs until chosen). Answers null
 * when the two can't be put together slide by slide; then one whole version has to be chosen.
 */
export function mergeServices(core, base, mine, theirs, { prefer = null } = {}) {
  const clashes = []
  const slideTitle = (id, ours, others) => ({ id, kind: 'slide', title: (ours || others)?.title || ((ours || others)?.kind === 'group' ? 'A section' : 'A slide'),
    removed: !ours ? 'mine' : !others ? 'theirs' : null })
  const items = mergeTable(base.items, mine.items, theirs.items, content, prefer, clashes, slideTitle)
  const resources = mergeTable(base.resources, mine.resources, theirs.resources, value => value, prefer, clashes, id => ({ id, kind: 'resource', title: 'A song or Bible text' }))
  // Each section's contents, and the service's order.
  for (const [id, item] of Object.entries(items)) {
    if (item.kind !== 'group') continue
    item.childIds = mergeList(base.items?.[id]?.childIds, mine.items?.[id]?.childIds ?? (base.items?.[id] ? [] : theirs.items?.[id]?.childIds),
      theirs.items?.[id]?.childIds ?? (base.items?.[id] ? [] : mine.items?.[id]?.childIds))
  }
  const project = { ...copy(theirs), items, resources, assets: { ...copy(theirs.assets), ...copy(mine.assets) } }
  project.rootItemIds = mergeList(base.rootItemIds, mine.rootItemIds, theirs.rootItemIds)
  // The service's own details (its title, date, screens and look), each as only one side changed it.
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    if (['items', 'resources', 'assets', 'rootItemIds', 'revision', 'updatedAt'].includes(key)) continue
    const was = base[key], ours = mine[key], others = theirs[key]
    if (same(ours, was) || same(ours, others)) continue
    if (same(others, was)) { project[key] = copy(ours); continue }
    clashes.push({ id: `service:${key}`, kind: 'service', title: key === 'title' ? 'The service’s name' : key === 'serviceDate' ? 'The service’s date' : 'The service’s settings' })
    const choice = prefer?.[`service:${key}`] || (typeof prefer === 'string' ? prefer : null)
    if (choice === 'mine') project[key] = copy(ours)
  }
  // Every slide listed once, in a list that exists; a slide one side kept in a section the other
  // removed goes where that section was.
  const listed = new Map()
  const lists = [[null, project.rootItemIds], ...Object.values(items).filter(item => item.kind === 'group').map(item => [item.id, item.childIds])]
  for (const [parentId, list] of lists) {
    for (let index = list.length - 1; index >= 0; index--) {
      const id = list[index]
      if (!items[id] || listed.has(id)) { list.splice(index, 1); continue }
      listed.set(id, parentId)
    }
  }
  for (const id of Object.keys(items)) {
    if (listed.has(id)) continue
    let from = parentIn(mine, id) || parentIn(theirs, id) || parentIn(base, id)
    let after = from ? from.list[from.list.indexOf(id) - 1] : undefined
    // Up from a section that is gone, to the list it was in.
    for (let guard = 0; from && from.parentId && !items[from.parentId] && guard < 20; guard++) {
      const outer = parentIn(mine, from.parentId) || parentIn(theirs, from.parentId) || parentIn(base, from.parentId)
      after = outer ? outer.list[outer.list.indexOf(from.parentId) - 1] : undefined
      from = outer
    }
    if (!from) return null
    const list = from.parentId ? items[from.parentId].childIds : project.rootItemIds
    const at = after !== undefined ? list.indexOf(after) : -1
    list.splice(at + 1, 0, id)
    listed.set(id, from.parentId)
  }
  try {
    const combined = core.normalizeServiceProject(project)
    core.compileServiceProject(combined, { allowEmpty: true })
    return { project: combined, clashes }
  } catch { return null }
}
