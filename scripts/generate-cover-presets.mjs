// Draws the built-in event cover backgrounds (public/covers/*.svg). Shapes only, no text or fonts,
// so they look the same everywhere and render to link-preview pictures. Seeded, so reruns match:
//   node scripts/generate-cover-presets.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const W = 1600, H = 900
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'covers')
const seeded = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const n = value => Math.round(value * 10) / 10
const svg = (defs, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs}<filter id="blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="18"/></filter></defs>${body}</svg>\n`
const linear = (id, stops, x2 = 0, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops.map(([at, color]) => `<stop offset="${at}" stop-color="${color}"/>`).join('')}</linearGradient>`
const radial = (id, stops) => `<radialGradient id="${id}">${stops.map(([at, color, opacity = 1]) => `<stop offset="${at}" stop-color="${color}" stop-opacity="${opacity}"/>`).join('')}</radialGradient>`
/** Places that keep at least `gap` apart (scaled by size), so big motifs never pile up. */
const spaced = (random, count, gap) => {
  const placed = []
  for (let tries = 0; placed.length < count && tries < count * 60; tries++) {
    const point = { x: random() * W, y: random() * H, size: random() }
    if (placed.every(other => Math.hypot(other.x - point.x, other.y - point.y) > gap * (0.6 + (point.size + other.size) / 2))) placed.push(point)
  }
  return placed
}
const bokeh = (random, count, colors, min, max, opacity) => Array.from({ length: count }, () =>
  `<circle cx="${n(random() * W)}" cy="${n(random() * H)}" r="${n(min + random() * (max - min))}" fill="${colors[Math.floor(random() * colors.length)]}" opacity="${opacity}" filter="url(#blur)"/>`).join('')

const covers = {
  // Night lights: a deep blue-to-violet sky with bright, scattered lights.
  night() {
    const random = seeded(11)
    const colors = ['#f2c14e', '#ff6b6b', '#4ecdc4', '#ffffff']
    const dots = Array.from({ length: 90 }, () => `<circle cx="${n(random() * W)}" cy="${n(random() * H)}" r="${n(2.5 + random() * 9)}" fill="${colors[Math.floor(random() * 4)]}" opacity="${n(0.55 + random() * 0.4)}"/>`).join('')
    return svg(linear('sky', [[0, '#0b1d3a'], [1, '#5b2a86']], 1, 1), `<rect width="${W}" height="${H}" fill="url(#sky)"/>${bokeh(random, 14, colors, 40, 95, 0.16)}${dots}`)
  },
  // Autumn: warm amber to burgundy, with falling leaves.
  autumn() {
    const random = seeded(23)
    const colors = ['#e76f51', '#f4a261', '#e9c46a', '#b5462f', '#9c4a1a']
    const leaves = Array.from({ length: 46 }, () => {
      const size = 0.6 + random() * 1.5, color = colors[Math.floor(random() * colors.length)]
      return `<g transform="translate(${n(random() * W)} ${n(random() * H)}) rotate(${n(random() * 360)}) scale(${n(size)})" opacity="${n(0.7 + random() * 0.3)}"><path d="M0-34C20-22 22 14 0 34C-22 14-20-22 0-34Z" fill="${color}"/><path d="M0-30V40" stroke="#5a2a12" stroke-opacity=".45" stroke-width="2.2" fill="none"/></g>`
    }).join('')
    return svg(linear('sky', [[0, '#f6c177'], [0.55, '#d0643f'], [1, '#6d2e46']]), `<rect width="${W}" height="${H}" fill="url(#sky)"/>${bokeh(random, 10, ['#ffd27a', '#ff9a5a'], 50, 110, 0.18)}${leaves}`)
  },
  // Spring: fresh green into warm light, with daisies and green sprigs.
  spring() {
    const random = seeded(37)
    const daisy = (x, y, size) => `<g transform="translate(${x} ${y}) rotate(${n(random() * 45)}) scale(${size})">${Array.from({ length: 10 }, (_, index) =>
      `<ellipse cx="0" cy="-17" rx="5.5" ry="13" fill="#ffffff" transform="rotate(${index * 36})"/>`).join('')}<circle r="8" fill="#f7c948"/><circle r="8" fill="none" stroke="#e0a526" stroke-width="1.5"/></g>`
    const leaf = (x, y, size) => `<g transform="translate(${x} ${y}) rotate(${n(random() * 360)}) scale(${size})" opacity="${n(0.75 + random() * 0.25)}"><path d="M0-24C14-14 15 10 0 24C-15 10-14-14 0-24Z" fill="${random() < 0.5 ? '#4f9a3a' : '#79b956'}"/><path d="M0-20V27" stroke="#2f6b22" stroke-opacity=".45" stroke-width="1.8" fill="none"/></g>`
    const daisies = spaced(random, 24, 120).map(point => daisy(n(point.x), n(point.y), n(0.7 + point.size * 1.5))).join('')
    const sprigs = Array.from({ length: 26 }, () => leaf(n(random() * W), n(random() * H), n(0.6 + random() * 1.1))).join('')
    const light = Array.from({ length: 40 }, () => `<circle cx="${n(random() * W)}" cy="${n(random() * H)}" r="${n(1.5 + random() * 3.5)}" fill="#fffbe0" opacity="${n(0.5 + random() * 0.45)}"/>`).join('')
    return svg(linear('sky', [[0, '#4e8f3a'], [0.5, '#8cc56a'], [1, '#e9f2b8']], 1, 1), `<rect width="${W}" height="${H}" fill="url(#sky)"/>${bokeh(random, 10, ['#fffbe0', '#c9e8a8'], 45, 100, 0.25)}${sprigs}${daisies}${light}`)
  },
  // Summer: a warm golden-to-coral glow with big tropical palm leaves.
  summer() {
    const random = seeded(41)
    const greens = ['#1b5e3b', '#22744a', '#2d8a57', '#3a9e63']
    // One palm frond: a curved stem with leaflets that shorten toward the tip.
    const frond = (x, y, angle, length, color) => {
      const bend = (random() - 0.5) * 0.9
      const at = t => {
        const along = t * length, side = Math.sin(t * Math.PI) * bend * length * 0.35
        return [along, side]
      }
      let stem = 'M0 0', leaflets = ''
      const steps = 22
      for (let index = 1; index <= steps; index++) {
        const t = index / steps
        const [px, py] = at(t)
        // The stem stops where the leaflets do, so no bare stick points into the middle.
        if (t <= 0.9) stem += ` L${n(px)} ${n(py)}`
        const [qx, qy] = at(Math.max(0, t - 0.02))
        const tangent = Math.atan2(py - qy, px - qx)
        const reach = length * 0.42 * Math.sin(Math.PI * Math.min(1, 0.15 + t)) * (1 - t * 0.55)
        for (const sideSign of [-1, 1]) {
          const a = tangent + sideSign * 1.0
          const tipX = px + Math.cos(a) * reach, tipY = py + Math.sin(a) * reach
          const width = reach * 0.13
          const nx = Math.cos(a + Math.PI / 2) * width, ny = Math.sin(a + Math.PI / 2) * width
          const mx = (px + tipX) / 2, my = (py + tipY) / 2
          leaflets += `<path d="M${n(px)} ${n(py)}Q${n(mx + nx)} ${n(my + ny)} ${n(tipX)} ${n(tipY)}Q${n(mx - nx)} ${n(my - ny)} ${n(px)} ${n(py)}Z"/>`
        }
      }
      return `<g transform="translate(${n(x)} ${n(y)}) rotate(${n(angle)})" fill="${color}"><path d="${stem}" stroke="${color}" stroke-width="${n(length * 0.009)}" stroke-linecap="round" fill="none"/>${leaflets}</g>`
    }
    // Framing fronds reach in from the edges; the middle stays open for the title.
    const fronds = [
      frond(-60, -40, 28, 620, greens[0]), frond(1660, -30, 152, 640, greens[1]), frond(-80, 760, -24, 560, greens[2]),
      frond(1690, 820, 200, 600, greens[0]), frond(520, -90, 70, 420, greens[3]), frond(1180, 980, -95, 430, greens[2]),
    ].join('')
    return svg(linear('sky', [[0, '#ffd166'], [0.5, '#ff9e5e'], [1, '#ef5b5b']], 1, 1),
      `<rect width="${W}" height="${H}" fill="url(#sky)"/>${bokeh(random, 14, ['#fff3c4', '#ffd6a5'], 50, 120, 0.28)}<g opacity=".92">${fronds}</g>`)
  },
  // Winter: icy blue with big, detailed snowflakes and falling snow.
  winter() {
    const random = seeded(53)
    const flakes = Array.from({ length: 110 }, () => `<circle cx="${n(random() * W)}" cy="${n(random() * H)}" r="${n(1.5 + random() * 4)}" fill="#ffffff" opacity="${n(0.45 + random() * 0.5)}"/>`).join('')
    const arm = 'M0 0V-30M-8-22 0-30 8-22M-7-12 0-19 7-12M-5-3 0-8 5-3'
    const star = (x, y, size) => `<g transform="translate(${x} ${y}) rotate(${n(random() * 30)}) scale(${size})" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity="${n(0.7 + random() * 0.3)}">${[0, 60, 120, 180, 240, 300].map(angle =>
      `<path d="${arm}" transform="rotate(${angle})"/>`).join('')}<circle r="3.5" fill="#ffffff" stroke="none"/></g>`
    const stars = spaced(random, 15, 210).map(point => star(n(point.x), n(point.y), n(1.4 + point.size * 2.6))).join('')
    return svg(linear('sky', [[0, '#14304f'], [0.6, '#3f6f9e'], [1, '#9cc3e6']], 1, 1), `<rect width="${W}" height="${H}" fill="url(#sky)"/>${bokeh(random, 12, ['#ffffff', '#cfe6ff'], 45, 100, 0.18)}${flakes}${stars}`)
  },
  // Sunny day: bright sky-blue into warm gold, with light pouring in from a corner.
  sunny() {
    const random = seeded(67)
    const rays = Array.from({ length: 9 }, (_, index) => {
      const angle = 8 + index * 9, spread = 2.2
      const point = degrees => `${n(Math.cos(degrees * Math.PI / 180) * 2400)} ${n(Math.sin(degrees * Math.PI / 180) * 2400)}`
      return `<path d="M0 0L${point(angle - spread)}L${point(angle + spread)}Z" fill="#ffffff" opacity="${n(0.08 + random() * 0.1)}"/>`
    }).join('')
    const sparkles = Array.from({ length: 70 }, () => `<circle cx="${n(random() * W)}" cy="${n(random() * H)}" r="${n(1.5 + random() * 4.5)}" fill="${random() < 0.6 ? '#ffffff' : '#ffe08a'}" opacity="${n(0.5 + random() * 0.45)}"/>`).join('')
    return svg(linear('sky', [[0, '#2f9be8'], [0.55, '#7cc6f2'], [1, '#ffd97a']], 1, 1) + radial('glow', [[0, '#fffbe6'], [0.5, '#fff1b8', 0.55], [1, '#fff1b8', 0]]),
      `<rect width="${W}" height="${H}" fill="url(#sky)"/><g transform="translate(-60 -60)">${rays}</g><circle cx="0" cy="0" r="620" fill="url(#glow)"/>${bokeh(random, 12, ['#ffffff', '#ffe08a'], 45, 100, 0.22)}${sparkles}`)
  },
}

mkdirSync(out, { recursive: true })
for (const [name, draw] of Object.entries(covers)) {
  const file = path.join(out, `${name}.svg`)
  writeFileSync(file, draw())
  console.log(`${name}.svg`, Math.round(draw().length / 1024), 'KB')
}
