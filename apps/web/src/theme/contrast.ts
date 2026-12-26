/** Relative luminance of one sRGB channel, 0 to 255 (WCAG 2.2). */
function channel(value: number): number {
  const c = value / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function luminance(colour: string): number {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour)
  if (!match?.[1]) throw new Error(`Not a hex colour: ${colour}`)
  // #abc is short for #aabbcc.
  const hex = match[1].length === 3 ? match[1].replace(/./g, '$&$&') : match[1]
  const [r, g, b] = [0, 2, 4].map((at) => channel(parseInt(hex.slice(at, at + 2), 16)))
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
}

/** WCAG's contrast ratio between two hex colours, from 1 to 21, in either order. */
export function contrastRatio(foreground: string, background: string): number {
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a)
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05)
}
