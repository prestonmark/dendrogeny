import { FILE_VERSION_LIMITS, type FileVersion } from '@dendrogeny/domain'

/* The square of a photo that becomes a person's main photo (#240), in the photo's own pixels. */

export interface Crop {
  x: number
  y: number
  size: number
}

export interface PhotoSize {
  width: number
  height: number
}

/** The smallest square offered: a face in fewer pixels is a blur. */
const MIN_CROP = 80
/** How much of the shorter side it covers at first, which leaves room to move it every way. */
const FIRST_SHARE = 0.6

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)
const shorter = ({ width, height }: PhotoSize) => Math.min(width, height)

/** How small and large the square can be. */
export function sizeLimits(photo: PhotoSize): { min: number; max: number } {
  return { min: Math.min(MIN_CROP, shorter(photo)), max: shorter(photo) }
}

/** Where the square starts: in the middle. */
export function firstCrop(photo: PhotoSize): Crop {
  const { min, max } = sizeLimits(photo)
  const size = clamp(Math.round(max * FIRST_SHARE), min, max)
  return {
    x: Math.floor((photo.width - size) / 2),
    y: Math.floor((photo.height - size) / 2),
    size,
  }
}

/** The square moved, as far as the photo's edges. */
export function moved(crop: Crop, across: number, down: number, photo: PhotoSize): Crop {
  return {
    x: clamp(crop.x + across, 0, photo.width - crop.size),
    y: clamp(crop.y + down, 0, photo.height - crop.size),
    size: crop.size,
  }
}

/** The square at another size, around the same middle unless an edge is in the way. */
export function resized(crop: Crop, size: number, photo: PhotoSize): Crop {
  const { min, max } = sizeLimits(photo)
  const next = clamp(Math.round(size), min, max)
  const shift = Math.round((crop.size - next) / 2)
  return moved({ ...crop, size: next }, shift, shift, photo)
}

/** The smallest version of the photo that has enough pixels in the square to be sharp. */
export function cropSource(photo: PhotoSize, { size }: Crop): Exclude<FileVersion, 'small'> {
  const shrunk = Math.min(
    1,
    FILE_VERSION_LIMITS.preview.pixels / Math.max(photo.width, photo.height),
  )
  return shrunk === 1 || size * shrunk >= FILE_VERSION_LIMITS.small.pixels ? 'preview' : 'original'
}
