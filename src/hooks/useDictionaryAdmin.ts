import { useCallback, useEffect, useState } from 'react'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { backend, isTauriRuntime } from '@/services/backend'
import { useToast } from '@/state/ToastContext'
import type { DictDownloadProgress, ManagedDictionaryStatus, NlpStatus } from '@/types/models'

const INITIAL_NLP_STATUS: NlpStatus = {
  vibratoLoaded: true,
  dictionaryCount: 0,
  totalTerms: 0,
}

export function useDictionaryAdmin() {
  const showToast = useToast()
  const [dictionaries, setDictionaries] = useState<ManagedDictionaryStatus[]>([])
  const [nlpStatus, setNlpStatus] = useState<NlpStatus>(INITIAL_NLP_STATUS)
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [downloadingPackId, setDownloadingPackId] = useState<string | null>(null)
  const [removingPackId, setRemovingPackId] = useState<string | null>(null)
  const [downloadProgress, setDownloadProgress] = useState<
    Record<string, DictDownloadProgress>
  >({})

  useEffect(() => {
    let cancelled = false
    Promise.all([backend.listManagedDictionaries(), backend.getNlpStatus()])
      .then(([dicts, nlp]) => {
        if (!cancelled) {
          setDictionaries(dicts)
          setNlpStatus(nlp)
        }
      })
      .catch((err) => console.error('Failed to load dictionary metadata:', err))
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!isTauriRuntime()) return
    let disposed = false
    let unlisten: UnlistenFn | null = null

    listen<DictDownloadProgress>('dictionary-download-progress', (event) => {
      if (disposed) return
      const payload = event.payload
      setDownloadProgress((prev) => {
        if (payload.stage === 'done' || payload.stage === 'error') {
          const next = { ...prev }
          delete next[payload.packId]
          return next
        }
        return { ...prev, [payload.packId]: payload }
      })
    })
      .then((fn) => {
        if (disposed) {
          fn()
        } else {
          unlisten = fn
        }
      })
      .catch((err) => console.error('Failed subscribing to dictionary download progress:', err))

    return () => {
      disposed = true
      if (unlisten) unlisten()
    }
  }, [])

  const refreshDictionaries = useCallback(async () => {
    const [dicts, nlp] = await Promise.all([
      backend.listManagedDictionaries(),
      backend.getNlpStatus(),
    ])
    setDictionaries(dicts)
    setNlpStatus(nlp)
  }, [])

  const checkForUpdates = useCallback(async () => {
    if (checkingUpdates || downloadingPackId !== null) return
    setCheckingUpdates(true)
    try {
      const updated = await backend.checkDictionaryUpdates()
      setDictionaries(updated)
      const updatable = updated.filter((d) => d.updateAvailable)
      if (updatable.length > 0) {
        showToast(
          `Update available for ${updatable.map((d) => d.name).join(', ')}`
        )
      } else {
        const installed = updated.filter((d) => d.installed)
        if (installed.length === 0) {
          showToast('Latest dictionary release is ready to download')
        } else {
          showToast('Dictionary is up to date')
        }
      }
    } catch (err) {
      showToast(`Update check failed: ${String(err)}`)
    } finally {
      setCheckingUpdates(false)
    }
  }, [checkingUpdates, downloadingPackId, showToast])

  const downloadOrUpdateDictionary = useCallback(
    async (packId: string) => {
      if (downloadingPackId !== null || removingPackId !== null) return
      setDownloadingPackId(packId)
      try {
        const result = await backend.downloadManagedDictionary(packId)
        const nlp = await backend.getNlpStatus()
        setDictionaries((prev) =>
          prev.map((d) => (d.packId === packId ? result : d))
        )
        setNlpStatus(nlp)
        showToast(
          `Installed ${result.name} (${result.termCount.toLocaleString()} entries)`
        )
      } catch (err) {
        showToast(`Dictionary download failed: ${String(err)}`)
      } finally {
        setDownloadingPackId(null)
        setDownloadProgress((prev) => {
          const next = { ...prev }
          delete next[packId]
          return next
        })
      }
    },
    [downloadingPackId, removingPackId, showToast]
  )

  const removeDictionary = useCallback(
    async (packId: string) => {
      if (removingPackId !== null || downloadingPackId !== null) return
      setRemovingPackId(packId)
      showToast('Removing dictionary…')
      try {
        await backend.removeManagedDictionary(packId)
        await refreshDictionaries()
        showToast('Removed dictionary')
      } catch (err) {
        showToast(`Failed to remove dictionary: ${String(err)}`)
      } finally {
        setRemovingPackId(null)
      }
    },
    [downloadingPackId, refreshDictionaries, removingPackId, showToast]
  )

  return {
    dictionaries,
    nlpStatus,
    checkingUpdates,
    downloadingPackId,
    removingPackId,
    downloadProgress,
    checkForUpdates,
    downloadOrUpdateDictionary,
    removeDictionary,
  }
}
