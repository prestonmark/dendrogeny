// Draws the PNG icons in public/ from the app's own oak (#178), for browsers that can't use
// public/favicon.svg and for iPhone home screens. Run it again only when the logo changes:
// `node scripts/make-icons.ts` from apps/web. It uses the browser Playwright installs for
// the end-to-end tests, so it needs no other tools.
import { chromium } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { OAK, OAK_SMALL } from '../src/brand/shapes.ts'

const GREEN = '#1f6f54'

/** An icon: the oak drawn at `mark` pixels in the middle of a `size`-pixel square. */
function page(size: number, mark: number, shape: readonly string[], colour: string, ground = '') {
  const paths = shape.map((d) => `<path d="${d}"/>`).join('')
  const offset = (size - mark) / 2
  return `<!doctype html><html><body style="margin:0;background:${ground || 'transparent'}">
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" style="display:block">
<svg x="${offset}" y="${offset}" width="${mark}" height="${mark}" viewBox="0 0 64 64" fill="${colour}" fill-rule="evenodd">${paths}</svg>
</svg></body></html>`
}

const ICONS = [
  // A tab icon: the simpler cut, in green on nothing, filling the square.
  { file: 'favicon-32.png', size: 32, html: page(32, 32, OAK_SMALL, GREEN) },
  // A home-screen icon: iPhones fill a see-through one with black, so it has a green ground,
  // like the app icon on the logo sheet.
  { file: 'apple-touch-icon.png', size: 180, html: page(180, 132, OAK, '#ffffff', GREEN) },
]

const browser = await chromium.launch()
try {
  for (const { file, size, html } of ICONS) {
    const tab = await browser.newPage({ viewport: { width: size, height: size } })
    await tab.setContent(html)
    await tab.screenshot({
      path: fileURLToPath(new URL(`../public/${file}`, import.meta.url)),
      omitBackground: true,
    })
    await tab.close()
    console.log(`Wrote public/${file}`)
  }
} finally {
  await browser.close()
}
