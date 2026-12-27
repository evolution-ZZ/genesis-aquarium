import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// Keep the release and GitHub Pages byte-identical. Avoid emptying docs/
// during a Vite build because it also holds the guide and validation notes.
const html = readFileSync('dist/index.html', 'utf8').replaceAll('\r\n', '\n')
if (/<script[^>]+src=|<link[^>]+rel="stylesheet"|<img[^>]+src="(?!data:)/i.test(html)) {
  throw new Error('离线构建仍引用外部资源，未更新 Pages。')
}
mkdirSync('docs', { recursive: true })
writeFileSync('dist/index.html', html)
writeFileSync('docs/index.html', html)
