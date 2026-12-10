#!/usr/bin/env node
/**
 * Turns a Canva/Figma SVG export of the photostrip into what the booth needs:
 *
 *   public/frame.webp  – the frame at OUTPUT width, with the photo windows TRANSPARENT
 *   src/frame.json     – frame size + exact window rectangles (read by src/config.ts)
 *
 *   npm run frame -- design/paskondalla-frame.canva.svg [--width 1080]
 *
 * How it finds the windows: the large plain-white rectangles in the design
 * (anything ≥ 40% of the strip's width that isn't the full-page background).
 * Everything drawn BEFORE them in the design gets holes cut where they are;
 * everything drawn AFTER them (stickers, text that overlap a window) stays on
 * top of the photos — exactly the stacking you see in the editor.
 *
 * Rendering uses your installed Chrome or Edge (set CHROME_PATH to override).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const input = args.find((a) => !a.startsWith('--'))
const widthArg = args.indexOf('--width')
const OUTPUT_WIDTH = widthArg >= 0 ? Number(args[widthArg + 1]) : 1080 // keep in sync with OUTPUT.width

if (!input) {
  console.error('Usage: npm run frame -- path/to/frame-export.svg [--width 1080]')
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

/** Translation a node's transform applies, or null if it also scales/rotates. */
function translateOf(node) {
  const t = node.name === '#doc' ? null : attr(node, 'transform')
  if (!t) return [0, 0]
  let m = t.match(/^\s*matrix\(([^)]+)\)\s*$/)
  if (m) {
    const [a, b, c, d, e, f] = m[1].trim().split(/[\s,]+/).map(Number)
    const identity = Math.abs(a - 1) < 1e-6 && Math.abs(b) < 1e-6 && Math.abs(c) < 1e-6 && Math.abs(d - 1) < 1e-6
    return identity ? [e, f] : null
  }
  m = t.match(/^\s*translate\(\s*([-\d.eE]+)(?:[\s,]+([-\d.eE]+))?\s*\)\s*$/)
  return m ? [Number(m[1]), Number(m[2] ?? 0)] : null
}

/** Total translation from the root to `node`'s own coordinate space (null if not translate-only). */
function offsetOf(node) {
  let x = 0
  let y = 0
  for (let n = node; n && n.name !== '#doc'; n = n.parent) {
    const t = translateOf(n)
    if (!t) return null
    x += t[0]
    y += t[1]
  }
  return [x, y]
}

/** Bounding box of a straight-edged path (M/L/H/V/Z only), else null. */
function rectOfPath(d) {
  if (!d || /[CcSsQqTtAa]/.test(d)) return null
  if (/[a-z]/.test(d.replace(/[eE]/g, ''))) return null // relative commands: not a plain export rectangle
  const nums = (d.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number)
  if (/[HV]/.test(d) || nums.length < 8) return null
  const xs = nums.filter((_, i) => i % 2 === 0)
  const ys = nums.filter((_, i) => i % 2 === 1)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

const doc = parseTree(src)
const svg = doc.children.find((n) => n.name === 'svg')
if (!svg) throw new Error('No <svg> element found')
const [vbX, vbY, vbW, vbH] = (attr(svg, 'viewBox') ?? `0 0 ${attr(svg, 'width')} ${attr(svg, 'height')}`)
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

// ── 3. Cut holes in everything drawn before the windows ────────────────────
const edits = [] // { pos, del, ins }
const masks = []
const NON_RENDER = new Set(['metadata', 'defs', 'title', 'desc', 'style', 'script'])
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
  edits.push({ pos: node.children[firstIndex].start, ins: `<g mask="url(#${id})">` })
  edits.push({ pos: stopAt.start, ins: '</g>' })
}

// Remove the white window shapes themselves.
for (const w of windows) edits.push({ pos: w.root.start, del: w.root.end - w.root.start, ins: '' })

const defs = svg.children.find((n) => n.name === 'defs')
if (defs) edits.push({ pos: defs.end - '</defs>'.length, ins: masks.join('') })
else edits.push({ pos: svg.openEnd, ins: `<defs>${masks.join('')}</defs>` })

// Apply back to front; at the same spot, delete before inserting.
edits.sort((a, b) => b.pos - a.pos || (b.del ?? 0) - (a.del ?? 0))
let out = src
for (const e of edits) out = out.slice(0, e.pos) + e.ins + out.slice(e.pos + (e.del ?? 0))

// ── 4. Render: trim the export's empty edges, then draw at OUTPUT width ────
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

// ── 5. Write the frame + its geometry ──────────────────────────────────────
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
