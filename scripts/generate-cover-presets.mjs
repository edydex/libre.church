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
  // Spring: soft sky over fresh green, with blossoms.
  spring() {
    const random = seeded(37)
    const petals = ['#ffffff', '#ffc8dd', '#ffafcc', '#fde4ef']
    const blossom = (x, y, size, color) => `<g transform="translate(${x} ${y}) scale(${size}) rotate(${n(random() * 72)})">${[0, 72, 144, 216, 288].map(angle =>
      `<ellipse cx="0" cy="-13" rx="9" ry="13" fill="${color}" transform="rotate(${angle})"/>`).join('')}<circle r="6" fill="#ffd166"/></g>`
    const flowers = Array.from({ length: 42 }, () => blossom(n(random() * W), n(random() * H), n(0.7 + random() * 1.6), petals[Math.floor(random() * petals.length)])).join('')
    const leaves = Array.from({ length: 18 }, () => `<ellipse cx="${n(random() * W)}" cy="${n(random() * H)}" rx="${n(7 + random() * 8)}" ry="${n(18 + random() * 12)}" fill="#7bc96f" opacity=".75" transform="rotate(${n(random() * 180)} 0 0)"/>`).join('')
    return svg(linear('sky', [[0, '#e6f4ff'], [0.5, '#fde2e4'], [1, '#bfe3b0']]), `<rect width="${W}" height="${H}" fill="url(#sky)"/>${bokeh(random, 10, ['#ffffff', '#ffd6e8'], 50, 100, 0.35)}${leaves}${flowers}`)
  },
  // Summer: bright sky, a warm sun and the sea.
  summer() {
    const wave = (y, amplitude, color, phase) => {
      let d = `M0 ${y}`
      for (let x = 0; x <= W; x += 40) d += ` L${x} ${n(y + Math.sin((x / W) * Math.PI * 4 + phase) * amplitude)}`
      return `<path d="${d} L${W} ${H} L0 ${H}Z" fill="${color}"/>`
    }
    return svg(linear('sky', [[0, '#48cae4'], [0.6, '#bdeefa'], [1, '#fff3c4']]) + radial('sun', [[0, '#fff3b0'], [0.45, '#ffd166'], [1, '#ffd166', 0]]),
      `<rect width="${W}" height="${H}" fill="url(#sky)"/><circle cx="1240" cy="230" r="260" fill="url(#sun)"/><circle cx="1240" cy="230" r="105" fill="#ffd166"/>`
      + wave(560, 18, '#90e0ef', 0.3) + wave(620, 22, '#00b4d8', 1.4) + wave(700, 26, '#0096c7', 2.6) + wave(790, 24, '#0077b6', 4.1))
  },
  // Winter: icy blue, snowy hills and falling snow.
  winter() {
    const random = seeded(53)
    const flakes = Array.from({ length: 140 }, () => `<circle cx="${n(random() * W)}" cy="${n(random() * H)}" r="${n(1.5 + random() * 5)}" fill="#ffffff" opacity="${n(0.5 + random() * 0.5)}"/>`).join('')
    const star = (x, y, size) => `<g transform="translate(${x} ${y}) scale(${size})" stroke="#ffffff" stroke-width="3" stroke-linecap="round" opacity=".9">${[0, 60, 120].map(angle =>
      `<path d="M0-22V22M-7-15 0-22 7-15M-7 15 0 22 7 15" fill="none" transform="rotate(${angle})"/>`).join('')}</g>`
    const stars = Array.from({ length: 12 }, () => star(n(random() * W), n(random() * H * 0.75), n(0.8 + random() * 1.4))).join('')
    return svg(linear('sky', [[0, '#1e3a5f'], [0.65, '#7fa7cf'], [1, '#d6e8f7']]),
      `<rect width="${W}" height="${H}" fill="url(#sky)"/>${bokeh(random, 8, ['#ffffff'], 50, 100, 0.2)}`
      + `<path d="M0 700 C300 610 520 640 800 690 C1080 740 1300 620 1600 660 V900 H0Z" fill="#eaf4ff"/><path d="M0 780 C260 730 560 760 860 800 C1160 840 1360 760 1600 790 V900 H0Z" fill="#ffffff"/>${stars}${flakes}`)
  },
  // Sunny day: blue sky, a bright sun, clouds and green hills.
  sunny() {
    const rays = Array.from({ length: 16 }, (_, index) => `<rect x="-7" y="-215" width="14" height="70" rx="7" fill="#ffe082" transform="rotate(${index * 22.5})"/>`).join('')
    const cloud = (x, y, size) => `<g transform="translate(${x} ${y}) scale(${size})" fill="#ffffff" opacity=".96"><circle cx="0" cy="0" r="52"/><circle cx="58" cy="-22" r="66"/><circle cx="128" cy="0" r="54"/><rect x="-10" y="0" width="150" height="52" rx="26"/></g>`
    return svg(linear('sky', [[0, '#3fa9f5'], [0.7, '#a8dcfb'], [1, '#e9f7ff']]) + radial('glow', [[0, '#fff8d6'], [1, '#fff8d6', 0]]),
      `<rect width="${W}" height="${H}" fill="url(#sky)"/><circle cx="300" cy="220" r="300" fill="url(#glow)" opacity=".8"/><g transform="translate(300 220)">${rays}<circle r="120" fill="#ffd54f"/></g>`
      + cloud(860, 200, 1.1) + cloud(1250, 330, 0.85) + cloud(600, 380, 0.7)
      + `<path d="M0 690 C300 600 560 640 860 700 C1140 755 1380 650 1600 690 V900 H0Z" fill="#8bc34a"/><path d="M0 780 C320 720 640 760 940 800 C1220 836 1420 770 1600 790 V900 H0Z" fill="#689f38"/>`)
  },
}

mkdirSync(out, { recursive: true })
for (const [name, draw] of Object.entries(covers)) {
  const file = path.join(out, `${name}.svg`)
  writeFileSync(file, draw())
  console.log(`${name}.svg`, Math.round(draw().length / 1024), 'KB')
}
