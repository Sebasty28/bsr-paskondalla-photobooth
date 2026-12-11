import { createReadStream, cpSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import basicSsl from '@vitejs/plugin-basic-ssl'

/**
 * The face-filter engine (MediaPipe, ~15 MB of WebAssembly) is served from this
 * site at mediapipe/wasm/ instead of a third-party CDN. It is copied out of
 * node_modules at build time (not committed) and only downloaded by visitors
 * the first time they pick a face filter.
 */
function mediapipeWasm(): Plugin {
  const src = fileURLToPath(new URL('./node_modules/@mediapipe/tasks-vision/wasm', import.meta.url))
  const files = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']
  const types: Record<string, string> = { js: 'text/javascript', wasm: 'application/wasm' }
  return {
    name: 'mediapipe-wasm',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.split('?')[0].match(/\/mediapipe\/wasm\/([\w.]+)$/)?.[1]
        if (!name || !files.includes(name)) return next()
        const file = join(src, name)
        res.setHeader('Content-Type', types[name.split('.').pop()!])
        res.setHeader('Content-Length', statSync(file).size)
        createReadStream(file).pipe(res)
      })
    },
    writeBundle(options) {
      const out = join(options.dir ?? 'dist', 'mediapipe', 'wasm')
      if (!existsSync(src)) throw new Error('@mediapipe/tasks-vision is not installed; run npm install')
      mkdirSync(out, { recursive: true })
      for (const f of files) cpSync(join(src, f), join(out, f))
    },
  }
}

// `npm run dev:phone` serves over HTTPS on your local network so phones and
// tablets can open the camera (browsers only allow the camera on https://).
export default defineConfig(({ mode }) => ({
  // Relative asset paths: the built `dist/` folder works from any host or sub-folder.
  base: './',
  plugins: [react(), tailwindcss(), mediapipeWasm(), ...(mode === 'phone' ? [basicSsl()] : [])],
}))
