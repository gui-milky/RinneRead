import { useCallback, useRef, useState } from 'react'
import { backend } from '@/services/backend'
import type { ActiveSelection, DictLookupResult, VocabLookupContext } from '@/types/models'

export function useDictionaryLookup() {
  const [dictLookup, setDictLookup] = useState<DictLookupResult | null>(null)
  const [dictLoading, setDictLoading] = useState(false)
  const [dictPopoverAnchor, setDictPopoverAnchor] = useState<ActiveSelection['rect'] | null>(null)
  const [dictLookupContext, setDictLookupContext] = useState<VocabLookupContext | null>(null)
  const requestIdRef = useRef(0)

  const lookupWord = useCallback(
    async (
      query: string,
      anchor?: ActiveSelection['rect'] | null,
      context?: VocabLookupContext | null
    ) => {
      const trimmed = query.trim()
      if (!trimmed) return

      const requestId = ++requestIdRef.current
      setDictLoading(true)
      if (anchor !== undefined) {
        setDictPopoverAnchor(anchor)
      }
      if (context !== undefined) {
        setDictLookupContext(context)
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
    },
    []
  )

  const closeDictPopover = useCallback(() => {
    requestIdRef.current += 1
    setDictLoading(false)
    setDictPopoverAnchor(null)
    setDictLookupContext(null)
  }, [])

  return {
    dictLookup,
    dictLoading,
    dictPopoverAnchor,
    dictLookupContext,
    lookupWord,
    closeDictPopover,
  }
}
