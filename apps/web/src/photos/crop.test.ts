import { describe, expect, it } from 'vitest'
import { cropSource, firstCrop, moved, resized, sizeLimits } from './crop.ts'

// The square of a photo that becomes a main photo (#240), in the photo's own pixels.

const WIDE = { width: 4000, height: 3000 }
const TALL = { width: 3000, height: 4000 }

describe('firstCrop', () => {
  it.each([
    ['a wide photo', WIDE],
    ['a tall photo', TALL],
  ])('starts in the middle of %s, with room to move it every way', (_, photo) => {
    const { x, y, size } = firstCrop(photo)
    expect(x).toBeGreaterThan(0)
    expect(y).toBeGreaterThan(0)
    expect(x * 2 + size).toBe(photo.width)
    expect(y * 2 + size).toBe(photo.height)
  })

  it('takes a tiny photo whole, as far as a square can', () => {
    expect(firstCrop({ width: 60, height: 50 })).toEqual({ x: 5, y: 0, size: 50 })
  })
})

describe('moving it', () => {
  const crop = { x: 1000, y: 1000, size: 800 }

  it('moves it across and down', () => {
    expect(moved(crop, 50, -30, WIDE)).toEqual({ x: 1050, y: 970, size: 800 })
  })

  it('stops at the edges', () => {
    expect(moved(crop, -9999, -9999, WIDE)).toEqual({ x: 0, y: 0, size: 800 })
    expect(moved(crop, 9999, 9999, WIDE)).toEqual({ x: 3200, y: 2200, size: 800 })
  })
})

describe('sizing it', () => {
  it('grows and shrinks around its middle', () => {
    expect(resized({ x: 1000, y: 1000, size: 800 }, 1000, WIDE)).toEqual({
      x: 900,
      y: 900,
      size: 1000,
    })
  })

  it('stays inside the photo when it grows beside an edge', () => {
    expect(resized({ x: 3600, y: 0, size: 400 }, 1000, WIDE)).toEqual({
      x: 3000,
      y: 0,
      size: 1000,
    })
  })

  it('goes from 80 pixels, below which a face is a blur, to the shorter side', () => {
    expect(sizeLimits(WIDE)).toEqual({ min: 80, max: 3000 })
    expect(sizeLimits({ width: 60, height: 50 })).toEqual({ min: 50, max: 50 })
    expect(resized({ x: 1000, y: 1000, size: 800 }, 1, WIDE).size).toBe(80)
    expect(resized({ x: 1000, y: 1000, size: 800 }, 9999, WIDE)).toEqual({
      x: 0,
      y: 0,
      size: 3000,
    })
  })
})

describe('cropSource: which version to cut it from', () => {
  // The preview of a 4,000 pixel photo is about half its size.
  it('is the preview when that is sharp enough, to save downloading the original', () => {
    expect(cropSource(WIDE, { x: 0, y: 0, size: 900 })).toBe('preview')
  })

  it('is the original for a small face in a large photo', () => {
    expect(cropSource(WIDE, { x: 0, y: 0, size: 300 })).toBe('original')
  })

  it('is the preview when the photo is no larger than that', () => {
    expect(cropSource({ width: 1600, height: 1200 }, { x: 0, y: 0, size: 100 })).toBe('preview')
  })
})
