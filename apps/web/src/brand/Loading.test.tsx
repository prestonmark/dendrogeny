import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Loading, LongWait } from './Loading.tsx'

afterEach(cleanup)

describe.each([
  ['Loading', Loading, 'short'],
  ['LongWait', LongWait, 'long'],
] as const)('%s', (_, Wait, kind) => {
  it('is a status whose words are what screen readers hear', () => {
    render(<Wait>Loading the tree…</Wait>)
    const status = screen.getByRole('status')
    expect(status.textContent).toBe('Loading the tree…')
  })

  it('keeps the words on screen beside the picture', () => {
    render(<Wait>Loading the tree…</Wait>)
    expect(screen.getByText('Loading the tree…')).toBe(screen.getByRole('status'))
  })

  it(`shows the ${kind} animation as decoration`, () => {
    render(<Wait>Loading the tree…</Wait>)
    const picture = screen.getByRole('status').querySelector('svg')
    expect(picture?.getAttribute('aria-hidden')).toBe('true')
    expect(picture?.getAttribute('data-wait')).toBe(kind)
  })
})

describe('the animations', () => {
  it('rocks the acorn for a short wait', () => {
    render(<Loading>Loading…</Loading>)
    expect(screen.getByRole('status').querySelector('.dg-rock')).not.toBeNull()
  })

  it('grows an acorn into an oak for a long wait', () => {
    render(<LongWait>Importing…</LongWait>)
    const status = screen.getByRole('status')
    for (const part of ['.dg-oak', '.dg-oakgrow', '.dg-sprout', '.dg-acorn', '.dg-acornsize']) {
      expect(status.querySelector(part), part).not.toBeNull()
    }
  })
})
