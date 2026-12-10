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
  // Spring: fresh greens, new leaves drifting, soft light.
  spring() {
    const random = seeded(37)
    const greens = ['#b7e4c7', '#95d5b2', '#74c69d', '#d8f3dc', '#c7e9a6']
    const leaves = Array.from({ length: 44 }, () => {
      const size = 0.5 + random() * 1.3, color = greens[Math.floor(random() * greens.length)]
      return `<g transform="translate(${n(random() * W)} ${n(random() * H)}) rotate(${n(random() * 360)}) scale(${n(size)})" opacity="${n(0.65 + random() * 0.3)}"><path d="M0-30C17-18 18 12 0 30C-18 12-17-18 0-30Z" fill="${color}"/><path d="M0-26V34" stroke="#2d6a4f" stroke-opacity=".35" stroke-width="2" fill="none"/></g>`
    }).join('')
    const light = Array.from({ length: 50 }, () => `<circle cx="${n(random() * W)}" cy="${n(random() * H)}" r="${n(1.5 + random() * 4)}" fill="#f1fbd9" opacity="${n(0.45 + random() * 0.5)}"/>`).join('')
    return svg(linear('sky', [[0, '#2d6a4f'], [0.55, '#52b788'], [1, '#a7d7a0']], 1, 1), `<rect width="${W}" height="${H}" fill="url(#sky)"/>${bokeh(random, 12, ['#e9f5c9', '#b7e4c7'], 45, 100, 0.22)}${leaves}${light}`)
  },
  // Summer: warm teal into gold, with sparkles.
  summer() {
    const random = seeded(41)
    const sparkle = (x, y, size, color) => `<path transform="translate(${x} ${y}) scale(${size})" d="M0-16C2-4 4-2 16 0C4 2 2 4 0 16C-2 4-4 2-16 0C-4-2-2-4 0-16Z" fill="${color}"/>`
    const sparkles = Array.from({ length: 34 }, () => sparkle(n(random() * W), n(random() * H), n(0.5 + random() * 1.5), random() < 0.6 ? '#fff6d5' : '#ffd166')).join('')
    const dots = Array.from({ length: 60 }, () => `<circle cx="${n(random() * W)}" cy="${n(random() * H)}" r="${n(2 + random() * 5)}" fill="${['#ffffff', '#ffd166', '#ffb4a2'][Math.floor(random() * 3)]}" opacity="${n(0.45 + random() * 0.45)}"/>`).join('')
    return svg(linear('sky', [[0, '#005f73'], [0.5, '#0a9396'], [1, '#ee9b00']], 1, 1), `<rect width="${W}" height="${H}" fill="url(#sky)"/>${bokeh(random, 14, ['#ffd166', '#94d2bd', '#ffb4a2'], 45, 110, 0.22)}${dots}${sparkles}`)
  },
  // Winter: icy blue with falling snowflakes.
  winter() {
    const random = seeded(53)
    const flakes = Array.from({ length: 150 }, () => `<circle cx="${n(random() * W)}" cy="${n(random() * H)}" r="${n(1.5 + random() * 5)}" fill="#ffffff" opacity="${n(0.45 + random() * 0.5)}"/>`).join('')
    const star = (x, y, size) => `<g transform="translate(${x} ${y}) scale(${size})" stroke="#ffffff" stroke-width="3" stroke-linecap="round" opacity="${n(0.6 + random() * 0.35)}">${[0, 60, 120].map(angle =>
      `<path d="M0-22V22M-7-15 0-22 7-15M-7 15 0 22 7 15" fill="none" transform="rotate(${angle})"/>`).join('')}</g>`
    const stars = Array.from({ length: 22 }, () => star(n(random() * W), n(random() * H), n(0.6 + random() * 1.6))).join('')
    return svg(linear('sky', [[0, '#14304f'], [0.6, '#3f6f9e'], [1, '#9cc3e6']], 1, 1), `<rect width="${W}" height="${H}" fill="url(#sky)"/>${bokeh(random, 12, ['#ffffff', '#cfe6ff'], 45, 100, 0.18)}${stars}${flakes}`)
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
