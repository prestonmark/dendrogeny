import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { CHILD, GRAPH, PARENT_A, UNNAMED } from '../testing/fake-api.ts'
import { PersonBox } from './PersonBox.tsx'

afterEach(cleanup)

const person = (id: string) => {
  const found = GRAPH.people.find((candidate) => candidate.id === id)
  if (!found) throw new Error(`No ${id} in the graph`)
  return found
}

// The box the tree view draws for each person (#84, #85). It is content only: the tree view
// wraps it in whatever control it needs.

describe('PersonBox', () => {
  it('shows the name and life years', () => {
    render(<PersonBox person={person(PARENT_A)} />)
    expect(screen.getByText('Ivy Larkspur')).toBeDefined()
    expect(screen.getByText('about 1850 – 1921')).toBeDefined()
  })

  it('says when no name was recorded', () => {
    render(<PersonBox person={person(UNNAMED)} />)
    expect(screen.getByText('No name recorded')).toBeDefined()
  })

  it('leaves out the years line when there are no dates', () => {
    const { container } = render(<PersonBox person={person(CHILD)} />)
    expect(container.textContent).toBe('Wren Larkspur')
  })

  it('can be highlighted, as the person the tree is centered on', () => {
    const { container } = render(<PersonBox person={person(CHILD)} highlighted />)
    expect(container.firstElementChild?.getAttribute('data-highlighted')).toBe('true')
  })

  it("isn't highlighted by default", () => {
    const { container } = render(<PersonBox person={person(CHILD)} />)
    expect(container.firstElementChild?.hasAttribute('data-highlighted')).toBe(false)
  })
})
