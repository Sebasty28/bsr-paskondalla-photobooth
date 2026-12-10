#!/usr/bin/env node
/**
 * Turns a Canva/Figma SVG export of the photostrip into what the booth needs:
 *
 *   public/frame.webp  – the frame at OUTPUT width, with the photo windows TRANSPARENT
 *   src/frame.json     – frame size + exact window rectangles (read by src/config.ts)
 *
 *   npm run frame -- design/paskondalla-frame.canva.svg
 *
 * Options
 *   --window-aspect 3:2   Widen the frame so each photo window has this shape
 *                         (the npm script passes 3:2). Skipped if the windows
 *                         already have it.
 *   --width 1080          Output width in px (keep in sync with OUTPUT.width).
 *
 * How it finds the windows: the large plain-white rectangles in the design
 * (anything ≥ 40% of the strip's width that isn't the full-page background).
 * Everything drawn BEFORE them in the design gets holes cut where they are;
 * everything drawn AFTER them (stickers, text that overlap a window) stays on
 * top of the photos — exactly the stacking you see in the editor.
 *
 * How widening works: the page gets wider by the amount the windows grow.
 * Layers centred on the page (title, footer, full-width backgrounds) stay put
 * and full-width backgrounds reveal more of themselves; every other layer moves
 * outward with the nearest window edge, so stickers that overlap a window
 * overlap it the same way. Nothing is stretched.
 *
 * Rendering uses your installed Chrome or Edge (set CHROME_PATH to override).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// ── Arguments ───────────────────────────────────────────────────────────────
const options = { width: '1080', 'window-aspect': null }
let input = null
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i]
  if (a.startsWith('--')) options[a.slice(2)] = process.argv[++i]
  else input = a
}
const OUTPUT_WIDTH = Number(options.width)
const WINDOW_ASPECT = options['window-aspect']
  ? options['window-aspect'].split(':').map(Number).reduce((w, h) => w / (h ?? 1))
  : null

if (!input) {
  console.error('Usage: npm run frame -- path/to/frame-export.svg [--window-aspect 3:2] [--width 1080]')
  process.exit(1)
}

// ── 1. Read the SVG as a tree of tag positions (no XML library needed) ─────
const src = fs.readFileSync(input, 'utf8')

function parseTree(text) {
  const tagRe = /<(\/?)([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g
  const doc = { name: '#doc', children: [], parent: null }
  let cur = doc
  for (const m of text.matchAll(tagRe)) {
    const [whole, closing, name, attrs, selfClosing] = m
    if (closing) {
      if (cur.name !== name) throw new Error(`Unbalanced </${name}> at ${m.index}`)
      cur.end = m.index + whole.length
      cur = cur.parent
      continue
    }
    const node = { name, attrs, start: m.index, openEnd: m.index + whole.length, children: [], parent: cur }
    cur.children.push(node)
    if (selfClosing) node.end = node.openEnd
    else cur = node
  }
  return doc
}

const attr = (node, key) => node.attrs.match(new RegExp(`\\s${key}="([^"]*)"`))?.[1]

// 2-D affine matrices as [a, b, c, d, e, f] (same order as SVG matrix()).
const IDENTITY = [1, 0, 0, 1, 0, 0]
const multiply = (m, n) => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
]
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]

function matrixOf(node) {
  const t = node.name === '#doc' ? null : attr(node, 'transform')
  if (!t) return IDENTITY
  let result = IDENTITY
  for (const [, fn, raw] of t.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const v = raw.trim().split(/[\s,]+/).map(Number)
    let m = IDENTITY
    if (fn === 'matrix') m = v
    else if (fn === 'translate') m = [1, 0, 0, 1, v[0], v[1] ?? 0]
    else if (fn === 'scale') m = [v[0], 0, 0, v[1] ?? v[0], 0, 0]
    else if (fn === 'rotate') {
      const r = (v[0] * Math.PI) / 180
      m = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]
    }
    result = multiply(result, m)
  }
  return result
}

/** Matrix from `node`'s own coordinates to the root (includes its own transform). */
function ctmOf(node) {
  const chain = []
  for (let n = node; n && n.name !== '#doc'; n = n.parent) chain.unshift(n)
  return chain.reduce((m, n) => multiply(m, matrixOf(n)), IDENTITY)
}

/** Translation applied to `node`'s children, or null if anything scales/rotates on the way. */
function offsetOf(node) {
  const m = ctmOf(node)
  const plain = Math.abs(m[0] - 1) < 1e-6 && Math.abs(m[1]) < 1e-6 && Math.abs(m[2]) < 1e-6 && Math.abs(m[3] - 1) < 1e-6
  return plain ? [m[4], m[5]] : null
}

/** Bounding box of a straight-edged path (M/L/Z only), else null. */
function rectOfPath(d) {
  if (!d || /[CcSsQqTtAaHhVv]/.test(d) || /[mlz]/.test(d)) return null
  const nums = (d.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number)
  if (nums.length < 8) return null
  const xs = nums.filter((_, i) => i % 2 === 0)
  const ys = nums.filter((_, i) => i % 2 === 1)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

/** Rough root-space bounding box of everything a node draws (clips ignored). */
function extentOf(node) {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  const add = ([x, y]) => {
    box.x0 = Math.min(box.x0, x)
    box.y0 = Math.min(box.y0, y)
    box.x1 = Math.max(box.x1, x)
    box.y1 = Math.max(box.y1, y)
  }
  ;(function walk(n) {
    if (n.name === 'image' || n.name === 'rect') {
      const m = ctmOf(n)
      const x = +(attr(n, 'x') ?? 0)
      const y = +(attr(n, 'y') ?? 0)
      const w = +(attr(n, 'width') ?? 0)
      const h = +(attr(n, 'height') ?? 0)
      for (const p of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) add(apply(m, ...p))
    } else if (n.name === 'path') {
      const m = ctmOf(n)
      const nums = (attr(n, 'd')?.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number)
      for (let i = 0; i + 1 < nums.length; i += 2) add(apply(m, nums[i], nums[i + 1]))
    }
    n.children.forEach(walk)
  })(node)
  return Number.isFinite(box.x0) ? box : null
}

const doc = parseTree(src)
const svg = doc.children.find((n) => n.name === 'svg')
if (!svg) throw new Error('No <svg> element found')
let [vbX, vbY, vbW, vbH] = (attr(svg, 'viewBox') ?? `0 0 ${attr(svg, 'width')} ${attr(svg, 'height')}`)
  .trim()
  .split(/[\s,]+/)
  .map(Number)

// ── 2. Find the photo windows ──────────────────────────────────────────────
const WHITE = /^(#fff|#ffffff|white|rgb\(255,\s*255,\s*255\))$/i
const windows = []
;(function walk(node) {
  for (const child of node.children) {
    if ((child.name === 'path' || child.name === 'rect') && WHITE.test(attr(child, 'fill') ?? '')) {
      const local =
        child.name === 'rect'
          ? { x: +(attr(child, 'x') ?? 0), y: +(attr(child, 'y') ?? 0), w: +attr(child, 'width'), h: +attr(child, 'height') }
          : rectOfPath(attr(child, 'd'))
      const off = offsetOf(child)
      if (local && off) {
        const r = { x: local.x + off[0], y: local.y + off[1], w: local.w, h: local.h }
        const isPage = r.w >= vbW * 0.9 && r.h >= vbH * 0.9
        if (!isPage && r.w >= vbW * 0.4 && r.h >= vbW * 0.1) windows.push({ node: child, rect: r })
      }
    }
    walk(child)
  }
})(svg)

if (!windows.length) {
  console.error('No photo windows found. They should be plain white rectangles in the design.')
  process.exit(1)
}
windows.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x)

// Climb from each white shape to the outermost group that only wraps that shape.
for (const w of windows) {
  let n = w.node
  while (n.parent !== svg && n.parent.children.length === 1) n = n.parent
  w.root = n
}
const parent = windows[0].root.parent
if (!windows.every((w) => w.root.parent === parent)) {
  console.error('The windows are in different groups of the SVG; flatten them into one layer and export again.')
  process.exit(1)
}

const edits = [] // { pos, del?, ins?, order? } applied at the end
const NON_RENDER = new Set(['metadata', 'defs', 'title', 'desc', 'style', 'script'])
const windowRoots = new Set(windows.map((w) => w.root))

/** svg → … → the group holding the windows. */
const chain = []
for (let n = parent; n !== doc; n = n.parent) chain.unshift(n)

// ── 3. Optional: widen the page so the windows get the requested shape ─────
if (WINDOW_ASPECT) {
  const { w, h } = windows[0].rect
  const grow = (h * WINDOW_ASPECT - w) / 2 // added to EACH side of every window
  if (Math.abs(grow) < 0.01 * vbW) {
    console.log('Windows already have that shape; not widening.')
  } else {
    if (grow < 0) throw new Error('--window-aspect would make the frame narrower; only widening is supported.')
    const center = vbX + vbW / 2
    const winLeft = Math.min(...windows.map((w) => w.rect.x))
    const winRight = Math.max(...windows.map((w) => w.rect.x + w.rect.w))
    let moved = 0

    // Every drawn layer around the windows: keep centred ones, move side ones outward.
    for (const level of chain) {
      for (const unit of level.children) {
        if (chain.includes(unit) || windowRoots.has(unit) || NON_RENDER.has(unit.name)) continue
        const box = extentOf(unit)
        if (!box) continue
        const cx = (box.x0 + box.x1) / 2
        const fullWidth = box.x1 - box.x0 >= 0.9 * vbW
        const centred = fullWidth || Math.abs(cx - center) <= 0.1 * vbW
        if (process.env.DEBUG_FRAME) {
          const kind = centred ? 'centre' : cx < center ? 'left ' : 'right'
          console.log(`  ${kind} x ${box.x0.toFixed(1)}..${box.x1.toFixed(1)}  y ${box.y0.toFixed(1)}..${box.y1.toFixed(1)}  @${unit.start}`)
        }
        if (centred) continue
        // Side layers follow the window edge on their side.
        const dx = cx < center ? -grow : grow
        const off = offsetOf(level)
        if (!off) throw new Error('A group around the artwork is scaled or rotated; this script only handles plain exports.')
        edits.push({ pos: unit.start, ins: `<g transform="translate(${dx} 0)">`, order: 1 })
        edits.push({ pos: unit.end, ins: '</g>', order: 0 })
        moved++
      }
    }

    // Page-wide rectangles (page fill, page clip paths) grow with the page.
    const pageWide = (r) => r && r.x <= vbX + 0.01 * vbW && r.x + r.w >= vbX + 0.99 * vbW
    ;(function walk(n) {
      for (const c of n.children) {
        if (c.name === 'path') {
          const r = rectOfPath(attr(c, 'd'))
          if (pageWide(r)) {
            const x0 = r.x - grow
            const x1 = r.x + r.w + grow
            const d = `M ${x0} ${r.y} L ${x1} ${r.y} L ${x1} ${r.y + r.h} L ${x0} ${r.y + r.h} Z`
            const tag = src.slice(c.start, c.openEnd).replace(/\sd="[^"]*"/, ` d="${d}"`)
            edits.push({ pos: c.start, del: c.openEnd - c.start, ins: tag })
          }
        } else if (c.name === 'rect' && n.name === 'clipPath') {
          const r = { x: +(attr(c, 'x') ?? 0), y: 0, w: +(attr(c, 'width') ?? 0), h: 0 }
          if (pageWide(r)) {
            const tag = src
              .slice(c.start, c.openEnd)
              .replace(/\sx="[^"]*"/, ` x="${r.x - grow}"`)
              .replace(/\swidth="[^"]*"/, ` width="${r.w + 2 * grow}"`)
            edits.push({ pos: c.start, del: c.openEnd - c.start, ins: tag })
          }
        }
        walk(c)
      }
    })(svg)

    // Masks without an explicit area default to a box sized from the old page; make it unlimited.
    ;(function walk(n) {
      for (const c of n.children) {
        if (c.name === 'mask' && !attr(c, 'width')) {
          const tag = src.slice(c.start, c.openEnd).replace(/^<mask/, '<mask x="-100000" y="-100000" width="200000" height="200000"')
          edits.push({ pos: c.start, del: c.openEnd - c.start, ins: tag })
        }
        walk(c)
      }
    })(svg)

    for (const w of windows) {
      w.rect = { ...w.rect, x: w.rect.x - grow, w: w.rect.w + 2 * grow }
    }
    vbX -= grow
    vbW += 2 * grow
    console.log(`Widened the frame by ${((2 * grow) / (vbW - 2 * grow) * 100).toFixed(0)}% (${moved} side layers moved outward).`)
  }
}

// ── 4. Cut holes in everything drawn before the windows ────────────────────
const masks = []
const firstWindowIndex = Math.min(...windows.map((w) => parent.children.indexOf(w.root)))

let level = 0
for (let node = parent, stopAt = parent.children[firstWindowIndex]; node !== doc; stopAt = node, node = node.parent) {
  const stopIndex = node.children.indexOf(stopAt)
  const firstIndex = node.children.findIndex((c, i) => i < stopIndex && !NON_RENDER.has(c.name))
  if (firstIndex === -1) continue
  const off = offsetOf(node)
  if (!off) throw new Error('A group around the windows is scaled or rotated; this script only handles plain exports.')
  const id = `photo-windows-${level++}`
  const pad = Math.max(vbW, vbH)
  const holes = windows
    .map(({ rect: r }) => `<rect x="${r.x - off[0]}" y="${r.y - off[1]}" width="${r.w}" height="${r.h}" fill="#000"/>`)
    .join('')
  masks.push(
    `<mask id="${id}" maskUnits="userSpaceOnUse" x="${vbX - pad - off[0]}" y="${vbY - pad - off[1]}" width="${vbW + 2 * pad}" height="${vbH + 2 * pad}">` +
      `<rect x="${vbX - pad - off[0]}" y="${vbY - pad - off[1]}" width="${vbW + 2 * pad}" height="${vbH + 2 * pad}" fill="#fff"/>${holes}</mask>`,
  )
  edits.push({ pos: node.children[firstIndex].start, ins: `<g mask="url(#${id})">`, order: 0 })
  edits.push({ pos: stopAt.start, ins: '</g>', order: 1 })
}

// Remove the white window shapes themselves.
for (const w of windows) edits.push({ pos: w.root.start, del: w.root.end - w.root.start })

const defs = svg.children.find((n) => n.name === 'defs')
if (defs) edits.push({ pos: defs.end - '</defs>'.length, ins: masks.join('') })
else edits.push({ pos: svg.openEnd, ins: `<defs>${masks.join('')}</defs>` })

// Apply back to front. At one spot: replace/delete first, then inserts in `order`.
const byPos = new Map()
for (const e of edits) {
  const g = byPos.get(e.pos) ?? { del: 0, replace: '', ins: [] }
  if (e.del) {
    g.del = Math.max(g.del, e.del)
    g.replace = e.ins ?? ''
  } else g.ins.push(e)
  byPos.set(e.pos, g)
}
let out = src
for (const pos of [...byPos.keys()].sort((a, b) => b - a)) {
  const g = byPos.get(pos)
  const inserted = g.ins.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((e) => e.ins).join('')
  out = out.slice(0, pos) + inserted + g.replace + out.slice(pos + g.del)
}

// ── 5. Render: trim the export's empty edges, then draw at OUTPUT width ────
const browserPath = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].find((p) => p && fs.existsSync(p))
if (!browserPath) {
  console.error('Chrome or Edge not found. Set CHROME_PATH to your browser executable.')
  process.exit(1)
}

const browser = await puppeteer.launch({ executablePath: browserPath, headless: true })
const page = await browser.newPage()
const rendered = await page.evaluate(
  async (svgText, vb, outW) => {
    const sized = (viewBox, w, h) =>
      svgText.replace(/<svg\b[^>]*>/, (tag) =>
        tag
          .replace(/\s(width|height|viewBox|preserveAspectRatio)="[^"]*"/g, '')
          .replace('<svg', `<svg width="${w}" height="${h}" viewBox="${viewBox.join(' ')}" preserveAspectRatio="none"`),
      )
    const draw = async (viewBox, w, h) => {
      const url = URL.createObjectURL(new Blob([sized(viewBox, w, h)], { type: 'image/svg+xml' }))
      const img = new Image()
      img.src = url
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      canvas.getContext('2d').drawImage(img, 0, 0, w, h)
      URL.revokeObjectURL(url)
      return canvas
    }

    // Pass 1 (2× size): find the edges where the artwork actually starts.
    const w1 = outW * 2
    const h1 = Math.round((w1 * vb[3]) / vb[2])
    const data = (await draw(vb, w1, h1)).getContext('2d').getImageData(0, 0, w1, h1).data
    const solidRow = (y) => {
      let n = 0
      for (let x = 0; x < w1; x++) if (data[(y * w1 + x) * 4 + 3] >= 128) n++
      return n >= w1 / 2
    }
    const solidCol = (x) => {
      let n = 0
      for (let y = 0; y < h1; y++) if (data[(y * w1 + x) * 4 + 3] >= 128) n++
      return n >= h1 / 2
    }
    let top = 0
    let bottom = h1 - 1
    let left = 0
    let right = w1 - 1
    while (top < bottom && !solidRow(top)) top++
    while (bottom > top && !solidRow(bottom)) bottom--
    while (left < right && !solidCol(left)) left++
    while (right > left && !solidCol(right)) right--
    const s = w1 / vb[2]
    const crop = [vb[0] + left / s, vb[1] + top / s, (right - left + 1) / s, (bottom - top + 1) / s]

    // Pass 2: the cropped artwork at exactly the output width.
    const h2 = Math.round((outW * crop[3]) / crop[2])
    const canvas = await draw(crop, outW, h2)
    return { crop, width: outW, height: h2, webp: canvas.toDataURL('image/webp', 0.9) }
  },
  out,
  [vbX, vbY, vbW, vbH],
  OUTPUT_WIDTH,
)
await browser.close()

// ── 6. Write the frame + its geometry ──────────────────────────────────────
const [cx, cy, cw] = rendered.crop
const scale = rendered.width / cw
const BLEED = 1 // px: photos tuck just under the window edges so no hairline shows
const slots = windows.map(({ rect: r }) => {
  const x = Math.floor((r.x - cx) * scale) - BLEED
  const y = Math.floor((r.y - cy) * scale) - BLEED
  return {
    x,
    y,
    w: Math.ceil((r.x + r.w - cx) * scale) + BLEED - x,
    h: Math.ceil((r.y + r.h - cy) * scale) + BLEED - y,
  }
})

const webpPath = path.join(ROOT, 'public', 'frame.webp')
fs.writeFileSync(webpPath, Buffer.from(rendered.webp.split(',')[1], 'base64'))
const json = { src: 'frame.webp', width: rendered.width, height: rendered.height, slots }
fs.writeFileSync(path.join(ROOT, 'src', 'frame.json'), JSON.stringify(json, null, 2) + '\n')

console.log(`Found ${windows.length} photo window(s).`)
console.log(`Wrote public/frame.webp (${rendered.width}×${rendered.height}, ${Math.round(fs.statSync(webpPath).size / 1024)} KB)`)
console.log('Wrote src/frame.json:')
for (const [i, s] of slots.entries()) console.log(`  slot ${i + 1}: x ${s.x}  y ${s.y}  ${s.w}×${s.h}`)
console.log('Open the site with ?debug to check the outlines line up.')
