import { useCallback, useRef, useState } from 'react'
import { backend } from '@/services/backend'
import type { ActiveSelection, DictLookupResult } from '@/types/models'

export function useDictionaryLookup() {
  const [dictLookup, setDictLookup] = useState<DictLookupResult | null>(null)
  const [dictLoading, setDictLoading] = useState(false)
  const [dictPopoverAnchor, setDictPopoverAnchor] = useState<ActiveSelection['rect'] | null>(null)
  const requestIdRef = useRef(0)

  const lookupWord = useCallback(async (query: string, anchor?: ActiveSelection['rect'] | null) => {
    const trimmed = query.trim()
    if (!trimmed) return

    const requestId = ++requestIdRef.current
    setDictLoading(true)
    if (anchor !== undefined) {
      setDictPopoverAnchor(anchor)
    }

    try {
      const result = await backend.lookupDictionary(trimmed)
      if (requestId === requestIdRef.current) {
        setDictLookup(result)
      }
    } catch (err) {
      console.error('Dictionary lookup failed:', err)
    } finally {
      if (requestId === requestIdRef.current) {
        setDictLoading(false)
      }
    }
  }, [])

  const closeDictPopover = useCallback(() => {
    requestIdRef.current += 1
    setDictLoading(false)
    setDictPopoverAnchor(null)
  }, [])

  return {
    dictLookup,
    dictLoading,
    dictPopoverAnchor,
    lookupWord,
    closeDictPopover,
  }
}
