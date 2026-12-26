import { useCallback, useEffect, useRef } from 'react'

/**
 * Whether the component is still on the page, so a job's polling stops when it leaves. A
 * function, as it changes while a call is awaited.
 */
export function useAlive(): () => boolean {
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  return useCallback(() => alive.current, [])
}
