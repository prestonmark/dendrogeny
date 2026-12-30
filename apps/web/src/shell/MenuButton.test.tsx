import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MENU_ITEM, MenuButton } from './MenuButton.tsx'

// A button that shows and hides a short list (#176), for the person page's More menu and
// later the header's menus (#172). The disclosure pattern, as the header's Menu already is:
// a list of ordinary buttons and links, not an ARIA menu.

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function renderMenu() {
  const chosen = vi.fn()
  render(
    <>
      <p>Outside the menu</p>
      <button type="button">After the menu</button>
      <MenuButton label="More" listLabel="More actions">
        {(close) => (
          <>
            <li>
              <button
                type="button"
                className={MENU_ITEM}
                onClick={() => {
                  chosen()
                  close()
                }}
              >
                First
              </button>
            </li>
            <li>
              <button type="button" className={MENU_ITEM}>
                Second
              </button>
            </li>
          </>
        )}
      </MenuButton>
    </>,
  )
  return { chosen, button: screen.getByRole('button', { name: 'More' }) }
}

const list = () => screen.queryByRole('list', { name: 'More actions' })

describe('MenuButton', () => {
  it('starts closed, with only the button', () => {
    const { button } = renderMenu()
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(list()).toBeNull()
    expect(screen.queryByRole('button', { name: 'First' })).toBeNull()
  })

  it('opens the list the button controls, and closes it again', () => {
    const { button } = renderMenu()
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    const opened = list()
    expect(opened).not.toBeNull()
    expect(button.getAttribute('aria-controls')).toBe(opened?.id)
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'First',
      'Second',
    ])
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(list()).toBeNull()
  })

  it('closes when an item is chosen', () => {
    const { button, chosen } = renderMenu()
    fireEvent.click(button)
    fireEvent.click(screen.getByRole('button', { name: 'First' }))
    expect(chosen).toHaveBeenCalledOnce()
    expect(list()).toBeNull()
  })

  it('closes on Escape and gives focus back to the button', () => {
    const { button } = renderMenu()
    fireEvent.click(button)
    const second = screen.getByRole('button', { name: 'Second' })
    second.focus()
    fireEvent.keyDown(second, { key: 'Escape' })
    expect(list()).toBeNull()
    expect(document.activeElement).toBe(button)
  })

  it('leaves focus alone on Escape when it is already closed', () => {
    renderMenu()
    const after = screen.getByRole('button', { name: 'After the menu' })
    after.focus()
    fireEvent.keyDown(after, { key: 'Escape' })
    expect(document.activeElement).toBe(after)
  })

  it('closes on a click outside, without moving focus', () => {
    const { button } = renderMenu()
    fireEvent.click(button)
    const after = screen.getByRole('button', { name: 'After the menu' })
    after.focus()
    fireEvent.pointerDown(screen.getByText('Outside the menu'))
    expect(list()).toBeNull()
    expect(document.activeElement).toBe(after)
  })

  it('stays open on a click inside', () => {
    const { button } = renderMenu()
    fireEvent.click(button)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Second' }))
    expect(list()).not.toBeNull()
  })

  it('closes when focus moves out of it, as Tab past the last item does', () => {
    const { button } = renderMenu()
    fireEvent.click(button)
    const second = screen.getByRole('button', { name: 'Second' })
    fireEvent.focusOut(second, {
      relatedTarget: screen.getByRole('button', { name: 'After the menu' }),
    })
    expect(list()).toBeNull()
  })

  it('stays open while focus moves between its items', () => {
    const { button } = renderMenu()
    fireEvent.click(button)
    fireEvent.focusOut(button, { relatedTarget: screen.getByRole('button', { name: 'First' }) })
    expect(list()).not.toBeNull()
  })

  describe('lines the list up with the button', () => {
    function placeButton(left: number, right: number, windowWidth: number) {
      vi.stubGlobal('innerWidth', windowWidth)
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ x: left, y: 100, width: right - left, height: 44 }),
      )
    }

    it("by the button's start when there's room to its right", () => {
      const { button } = renderMenu()
      placeButton(16, 96, 360)
      fireEvent.click(button)
      expect(list()?.closest('[data-align]')?.getAttribute('data-align')).toBe('start')
    })

    it("by the button's end when the list would run off the screen", () => {
      const { button } = renderMenu()
      placeButton(260, 344, 360)
      fireEvent.click(button)
      expect(list()?.closest('[data-align]')?.getAttribute('data-align')).toBe('end')
    })
  })
})
