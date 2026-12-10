import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import basicSsl from '@vitejs/plugin-basic-ssl'

// `npm run dev:phone` serves over HTTPS on your local network so phones and
// tablets can open the camera (browsers only allow the camera on https://).
export default defineConfig(({ mode }) => ({
  // Relative asset paths: the built `dist/` folder works from any host or sub-folder.
  base: './',
  plugins: [react(), tailwindcss(), ...(mode === 'phone' ? [basicSsl()] : [])],
}))
