import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OAK, OAK_SMALL } from '../../../apps/web/src/brand/shapes.ts'

// The Cognito sign-in pages' look (#180): managed login branding in the app's colours, with
// the oak as the form logo and favicon. Cognito takes colours as RRGGBBAA without a #.

const here = (name: string) => new URL(name, import.meta.url)
const brandingFile = (name: string) => readFileSync(here(`./branding/${name}`))
const settings = JSON.parse(brandingFile('settings.json').toString('utf8')) as Json

type Json = { [key: string]: Json } | Json[] | string | number | boolean | null
type Mode = 'lightMode' | 'darkMode'
const MODES: readonly Mode[] = ['lightMode', 'darkMode']

/** The app's theme colours (apps/web/src/index.css), as Cognito writes them, in each mode. */
function themeColours(): Record<Mode, Record<string, string>> {
  const css = readFileSync(here('../../../apps/web/src/index.css'), 'utf8')
  const [light = '', dark = ''] = css.split('@media (prefers-color-scheme: dark)')
  const read = (block: string) =>
    Object.fromEntries(
      [...block.matchAll(/--color-([a-z-]+):\s*#([0-9a-f]{6});/g)].map(
        ([, name = '', hex = '']) => [name, `${hex}ff`],
      ),
    )
  const lightColours = read(light)
  return { lightMode: lightColours, darkMode: { ...lightColours, ...read(dark) } }
}
const THEME = themeColours()

/** The value at a dotted path, with `{mode}` standing for lightMode or darkMode. */
function at(path: string, mode: Mode): Json | undefined {
  let value: Json | undefined = settings
  for (const key of path.replace('{mode}', mode).split('.')) {
    value =
      value !== null && typeof value === 'object' && !Array.isArray(value) ? value[key] : undefined
  }
  return value
}

/** Every colour in the settings, with the mode it belongs to. */
function colours(
  value: Json,
  mode?: Mode,
  path = '',
): { path: string; mode?: Mode; colour: string }[] {
  if (typeof value === 'string') {
    return /^[0-9a-fA-F]{8}$/.test(value) ? [{ path, mode, colour: value.toLowerCase() }] : []
  }
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, child]) =>
    colours(child, MODES.includes(key as Mode) ? (key as Mode) : mode, `${path}.${key}`),
  )
}

describe('the sign-in pages follow the device, like the app', () => {
  it('switches between light and dark with the device', () => {
    expect(at('categories.global.colorSchemeMode', 'lightMode')).toBe('DYNAMIC')
  })

  it('shows the oak above the form, and none of Cognito’s own pictures', () => {
    expect(at('components.form.logo', 'lightMode')).toMatchObject({
      enabled: true,
      position: 'TOP',
      location: 'CENTER',
      formInclusion: 'IN',
    })
    expect(at('categories.form.displayGraphics', 'lightMode')).toBe(false)
    expect(at('components.pageBackground.image.enabled', 'lightMode')).toBe(false)
    expect(at('components.form.backgroundImage.enabled', 'lightMode')).toBe(false)
  })

  it('uses the SVG and ICO favicons', () => {
    expect(at('components.favicon.enabledTypes', 'lightMode')).toEqual(['ICO', 'SVG'])
  })
})

describe('the colours are the app’s', () => {
  it.each([
    ['components.pageBackground.{mode}.color', 'page'],
    ['components.form.{mode}.backgroundColor', 'surface'],
    ['components.form.{mode}.borderColor', 'line'],
    ['components.pageText.{mode}.headingColor', 'ink'],
    ['components.pageText.{mode}.bodyColor', 'ink'],
    ['components.pageText.{mode}.descriptionColor', 'quiet'],
    ['components.primaryButton.{mode}.defaults.backgroundColor', 'accent'],
    ['components.primaryButton.{mode}.defaults.textColor', 'on-accent'],
    ['components.secondaryButton.{mode}.defaults.backgroundColor', 'surface'],
    ['components.secondaryButton.{mode}.defaults.borderColor', 'quiet'],
    ['components.secondaryButton.{mode}.defaults.textColor', 'ink'],
    ['components.secondaryButton.{mode}.hover.backgroundColor', 'highlight'],
    ['components.idpButton.standard.{mode}.defaults.backgroundColor', 'surface'],
    ['components.idpButton.standard.{mode}.defaults.borderColor', 'quiet'],
    ['components.idpButton.standard.{mode}.defaults.textColor', 'ink'],
    ['components.idpButton.standard.{mode}.hover.backgroundColor', 'highlight'],
    ['components.alert.{mode}.error.backgroundColor', 'error'],
    ['componentClasses.input.{mode}.defaults.backgroundColor', 'surface'],
    ['componentClasses.input.{mode}.defaults.borderColor', 'quiet'],
    ['componentClasses.input.{mode}.placeholderColor', 'quiet'],
    ['componentClasses.inputLabel.{mode}.textColor', 'ink'],
    ['componentClasses.inputDescription.{mode}.textColor', 'quiet'],
    ['componentClasses.link.{mode}.defaults.textColor', 'accent'],
    ['componentClasses.link.{mode}.hover.textColor', 'ink'],
    ['componentClasses.focusState.{mode}.borderColor', 'focus'],
    ['componentClasses.divider.{mode}.borderColor', 'line'],
  ])('%s is %s', (path, name) => {
    for (const mode of MODES) {
      expect(at(path, mode), mode).toBe(THEME[mode][name])
    }
  })

  it('darkens the main button on hover as the app does, with the accent at 90%', () => {
    for (const mode of MODES) {
      expect(at('components.primaryButton.{mode}.hover.backgroundColor', mode)).toBe(
        `${(THEME[mode].accent ?? '').slice(0, 6)}e6`,
      )
    }
  })

  it('has no colour that isn’t one of the app’s, in its own mode', () => {
    const strays = colours(settings).filter(({ mode, colour }) => {
      const allowed = mode ? Object.values(THEME[mode]) : []
      return !allowed.some((theme) => theme.slice(0, 6) === colour.slice(0, 6))
    })
    expect(strays).toEqual([])
  })

  it('rounds corners like the app: cards, fields, and pill buttons', () => {
    expect(at('components.form.borderRadius', 'lightMode')).toBe(16)
    expect(at('componentClasses.input.borderRadius', 'lightMode')).toBe(12)
    expect(at('componentClasses.buttons.borderRadius', 'lightMode')).toBeGreaterThanOrEqual(20)
  })
})

describe('the pictures are the app’s oak', () => {
  const paths = (svg: string) => [...svg.matchAll(/ d="([^"]+)"/g)].map(([, d = '']) => d)
  const fill = (svg: string) => /<svg[^>]* fill="#([0-9a-f]{6})"/.exec(svg)?.[1]

  it.each([
    ['form-logo-light.svg', OAK, 'lightMode'],
    ['form-logo-dark.svg', OAK, 'darkMode'],
    ['favicon-light.svg', OAK_SMALL, 'lightMode'],
    ['favicon-dark.svg', OAK_SMALL, 'darkMode'],
  ] as const)('%s is the oak in the accent colour', (file, shape, mode) => {
    const svg = brandingFile(file).toString('utf8')
    expect(paths(svg)).toEqual(shape)
    expect(`${fill(svg) ?? ''}ff`).toBe(THEME[mode].accent)
    expect(svg).not.toContain('<metadata')
    expect(svg.length).toBeLessThan(6000)
  })

  it('favicon.ico holds the app’s 32-pixel PNG favicon', () => {
    const ico = brandingFile('favicon.ico')
    const png = readFileSync(here('../../../apps/web/public/favicon-32.png'))
    // ICONDIR: reserved 0, type 1 (icon), one image; then its 16-byte entry.
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([0, 1, 1])
    expect([ico[6], ico[7]]).toEqual([32, 32])
    const size = ico.readUInt32LE(14)
    const offset = ico.readUInt32LE(18)
    expect(ico.subarray(offset, offset + size)).toEqual(png)
  })
})

describe('the auth module', () => {
  const main = readFileSync(here('./main.tf'), 'utf8')

  it('sends these settings instead of Cognito’s own', () => {
    // The provider takes settings or Cognito's own values, never both.
    expect(main).not.toContain('use_cognito_provided_values')
    expect(main).toContain('file("${path.module}/branding/settings.json")')
  })

  it.each([
    ['FORM_LOGO', 'LIGHT', 'SVG', 'form-logo-light.svg'],
    ['FORM_LOGO', 'DARK', 'SVG', 'form-logo-dark.svg'],
    ['FAVICON_SVG', 'LIGHT', 'SVG', 'favicon-light.svg'],
    ['FAVICON_SVG', 'DARK', 'SVG', 'favicon-dark.svg'],
    ['FAVICON_ICO', 'LIGHT', 'ICO', 'favicon.ico'],
    ['FAVICON_ICO', 'DARK', 'ICO', 'favicon.ico'],
  ])('uploads %s for %s from %s', (category, mode, extension, file) => {
    expect(main).toMatch(
      new RegExp(
        `\\{\\s*category\\s*=\\s*"${category}"\\s*,\\s*color_mode\\s*=\\s*"${mode}"\\s*,\\s*extension\\s*=\\s*"${extension}"\\s*,\\s*file\\s*=\\s*"${file.replace('.', '\\.')}"\\s*\\}`,
      ),
    )
  })

  it('uses every file in branding/', () => {
    for (const file of readdirSync(here('./branding'))) {
      if (file !== 'settings.json') expect(main).toContain(`"${file}"`)
    }
  })
})
