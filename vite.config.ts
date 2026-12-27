import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

// Keep the release portable. No server, CDN or fonts required on the display PC.
export default defineConfig({
  plugins: [viteSingleFile()],
  build: { target: 'es2022' },
})
