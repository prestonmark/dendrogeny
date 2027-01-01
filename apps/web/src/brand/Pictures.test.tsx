import { cleanup, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { AddRelativesPicture, OptionsPicture, TapToCenterPicture } from '../help/HelpPictures.tsx'
import { EmptyTreePicture, NoTreesPicture, NotFoundPicture, WelcomePicture } from './Pictures.tsx'
import { ACORN, ACORN_SMALL, LONG_WAIT, OAK } from './shapes.ts'

// The illustrations (#181): style A, "Grove", flat shapes in layered greens, built from the
// logo's oak, acorn and sprout. Colours come from theme classes, so they follow dark mode.

afterEach(cleanup)

const paths = (svg: Element) => [...svg.querySelectorAll('path')].map((p) => p.getAttribute('d'))

/** How many times a whole shape is drawn in the picture. */
function times(svg: Element, shape: readonly string[]) {
  const drawn = paths(svg)
  return Math.min(...shape.map((d) => drawn.filter((each) => each === d).length))
}

function picture(element: ReactElement, name: string) {
  const { container } = render(element)
  const svg = container.querySelector(`svg[data-picture="${name}"]`)
  if (!svg) throw new Error(`No ${name} picture`)
  return svg
}

const DECORATIVE = [
  ['welcome', <WelcomePicture key="welcome" />],
  ['no-trees', <NoTreesPicture key="no-trees" />],
  ['empty-tree', <EmptyTreePicture key="empty-tree" />],
  ['not-found', <NotFoundPicture key="not-found" />],
] as const

describe.each(DECORATIVE)('the %s picture', (name, element) => {
  it('is decoration, hidden from screen readers', () => {
    const svg = picture(element, name)
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(svg.getAttribute('focusable')).toBe('false')
    expect(svg.getAttribute('role')).toBeNull()
  })

  it('takes its colours from the theme, so dark mode changes them, with no inline styles', () => {
    const svg = picture(element, name)
    expect(svg.outerHTML).not.toMatch(/#[0-9a-f]{3,6}\b/i)
    expect(svg.outerHTML).not.toContain('style=')
    for (const shape of svg.querySelectorAll('[class*="fill-"]')) {
      expect(shape.getAttribute('class')).toMatch(
        /\bfill-(accent|highlight|art-mid|art-pale|art-faint|surface|line|quiet)\b/,
      )
    }
  })

  it('shrinks to fit: a viewBox and no fixed size', () => {
    const svg = picture(element, name)
    expect(svg.getAttribute('viewBox')).toMatch(/^0 0 \d+ \d+$/)
    expect(svg.getAttribute('width')).toBeNull()
    expect(svg.getAttribute('height')).toBeNull()
    expect(svg.getAttribute('class')).toContain('w-full')
  })
})

describe('the pictures draw the logo’s own shapes', () => {
  it('welcome: three oaks on a hill, two acorns and a sprout', () => {
    const svg = picture(<WelcomePicture />, 'welcome')
    expect(times(svg, OAK)).toBe(3)
    expect(times(svg, ACORN)).toBe(2)
    expect(times(svg, LONG_WAIT.sprout)).toBe(1)
  })

  it('no trees: the acorn and a sprout', () => {
    const svg = picture(<NoTreesPicture />, 'no-trees')
    expect(times(svg, ACORN)).toBe(1)
    expect(times(svg, LONG_WAIT.sprout)).toBe(1)
    expect(times(svg, OAK)).toBe(0)
  })

  it('empty tree: the sprout in front of a faint oak', () => {
    const svg = picture(<EmptyTreePicture />, 'empty-tree')
    expect(times(svg, LONG_WAIT.sprout)).toBe(1)
    expect(times(svg, OAK)).toBe(1)
    expect(svg.querySelector('.fill-art-faint')).not.toBeNull()
  })

  it('page not found: a signpost beside a faint oak, with an acorn', () => {
    const svg = picture(<NotFoundPicture />, 'not-found')
    expect(svg.querySelectorAll('[data-sign]')).toHaveLength(2)
    expect(times(svg, OAK)).toBe(1)
    expect(times(svg, ACORN)).toBe(1)
  })
})

describe('the help pictures', () => {
  it.each([
    [
      <TapToCenterPicture key="tap" />,
      "Tapping a box centers the tree on that person. A dashed tag says how many more aren't shown.",
    ],
    [
      <OptionsPicture key="options" />,
      'The Options panel: More and Fewer for the generations above and below, then Print, Save as image and Show photos.',
    ],
    [
      <AddRelativesPicture key="add" />,
      "A person's Family section, with an acorn beside each add link: Add a parent, Add a partner, Add a child, and Add a brother or sister.",
    ],
  ])('carry meaning, so each is a picture with a short description: %#', (element, name) => {
    render(element)
    const svg = screen.getByRole('img', { name })
    expect(svg.getAttribute('viewBox')).toMatch(/^0 0 \d+ \d+$/)
    expect(svg.getAttribute('class')).toContain('w-full')
    expect(svg.outerHTML).not.toMatch(/#[0-9a-f]{3,6}\b/i)
  })

  it('show no names or dates, only grey bars where words would be', () => {
    render(
      <>
        <TapToCenterPicture />
        <OptionsPicture />
        <AddRelativesPicture />
      </>,
    )
    const words = [...document.querySelectorAll('svg text')].map((text) => text.textContent)
    expect(words.every((word) => /^(\d+ more|More|Fewer|[−+])$/.test(word))).toBe(true)
  })

  it('draws the "N more" tag dashed, as the tree does', () => {
    render(<TapToCenterPicture />)
    const tag = document.querySelector('[data-more-tag] rect')
    expect(tag?.getAttribute('stroke-dasharray')).toBeTruthy()
  })

  it('draws an acorn beside each add link, in the simpler cut for small sizes', () => {
    render(<AddRelativesPicture />)
    const svg = screen.getByRole('img')
    expect(times(svg, ACORN_SMALL)).toBe(4)
  })
})
