'use client'

import { useEffect } from 'react'

/** Loads a panel again when the page is told something changed ("heritage:refresh", which the sandbox says when another tab or phone changed something). */
export function useRefreshed(load: () => unknown) {
  useEffect(() => {
    const again = () => { void load() }
    window.addEventListener('heritage:refresh', again)
    return () => window.removeEventListener('heritage:refresh', again)
  }, [load])
}
