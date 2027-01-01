import { useState } from 'react'
import { ApiError } from '../api.ts'
import { SESSION_ENDED } from '../ui.tsx'
import { useFileLinks } from './file-links.ts'

/** Opens a PDF in a new tab, with a link made when it's asked for, and says why if it can't. */
export function useOpenDocument(fileId: string) {
  const links = useFileLinks()
  const [failure, setFailure] = useState<string>()

  const open = async () => {
    setFailure(undefined)
    // Opened at once: a browser blocks a tab opened later than the press.
    const tab = window.open('', '_blank')
    if (!tab) {
      setFailure('Your browser blocked the new tab. Allow this site to open tabs, then try again.')
      return
    }
    // The document's tab mustn't be able to reach this one.
    tab.opener = null
    try {
      const url = await links.get(fileId, 'original')
      if (url === undefined) throw new Error('No such file')
      tab.location.replace(url)
    } catch (error) {
      tab.close()
      setFailure(
        error instanceof ApiError && error.status === 401
          ? SESSION_ENDED
          : "We couldn't open this document. Please try again.",
      )
    }
  }
  return { open: () => void open(), failure }
}
