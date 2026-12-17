import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { uint8ArrayToBase64 } from '@/engines/imageViewer'
import { DEFAULT_APP_PREFERENCES } from '@/theme/appearance'
import type {
  AppPreferences,
  AppPreferencesUpdate,
  Book,
  BookSettingsUpdate,
  Bookmark,
  CreateBookmarkInput,
  CreateNoteInput,
  DictLookupResult,
  GlobalVocab,
  JpToken,
  ManagedDictionaryStatus,
  NlpStatus,
  Note,
  ReadingOverride,
  ReadingProgressUpdate,
  UpdateBookmarkInput,
  UpdateNoteInput,
  UpsertVocabInput,
} from '@/types/models'

export { DEFAULT_APP_PREFERENCES }

const PREFS_STORAGE_KEY = 'rinneread.app_preferences.v1'

function readLocalPreferences(): AppPreferences {
  if (typeof window === 'undefined' || !window.localStorage) {
    return DEFAULT_APP_PREFERENCES
  }
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY)
    if (!raw) return DEFAULT_APP_PREFERENCES
    return { ...DEFAULT_APP_PREFERENCES, ...JSON.parse(raw) }
  } catch {
    return DEFAULT_APP_PREFERENCES
  }
}

function writeLocalPreferences(prefs: AppPreferences): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Ignore storage quota errors in browser preview
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export function toEpubFile(
  raw: ArrayBuffer | Uint8Array | number[],
  filename = 'book.epub'
): File {
  const bytes =
    raw instanceof Uint8Array
      ? raw
      : raw instanceof ArrayBuffer
        ? new Uint8Array(raw)
        : Uint8Array.from(raw)
  const copy = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(copy).set(bytes)
  return new File([copy], filename, { type: 'application/epub+zip' })
}

export const backend = {
  async listBooks(): Promise<Book[]> {
    if (!isTauriRuntime()) return []
    return invoke<Book[]>('list_books')
  },

  async pickAndImportBook(): Promise<Book | null> {
    if (!isTauriRuntime()) return null
    const selected = await open({
      multiple: false,
      title: 'Import Japanese EPUB',
      filters: [{ name: 'EPUB Books', extensions: ['epub'] }],
    })
    if (!selected || typeof selected !== 'string') return null
    return invoke<Book>('import_book', { path: selected })
  },

  async readBookBlob(bookHash: string): Promise<File> {
    const raw = await invoke<ArrayBuffer | Uint8Array | number[]>('read_book_binary', { bookHash })
    return toEpubFile(raw, `${bookHash}.epub`)
  },

  async getAppPreferences(): Promise<AppPreferences> {
    if (!isTauriRuntime()) return readLocalPreferences()
    return invoke<AppPreferences>('get_app_preferences')
  },

  async updateAppPreferences(input: AppPreferencesUpdate): Promise<AppPreferences> {
    if (!isTauriRuntime()) {
      const next: AppPreferences = {
        ...readLocalPreferences(),
        ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)),
        updatedAt: Date.now(),
      }
      writeLocalPreferences(next)
      return next
    }
    return invoke<AppPreferences>('update_app_preferences', { input })
  },

  async updateBookSettings(input: BookSettingsUpdate): Promise<Book> {
    return invoke<Book>('update_book_settings', { input })
  },

  async updateReadingProgress(input: ReadingProgressUpdate): Promise<Book | null> {
    if (!isTauriRuntime()) return null
    return invoke<Book>('update_reading_progress', { input })
  },

  async deleteBook(bookHash: string): Promise<void> {
    await invoke('delete_book', { bookHash })
  },

  async listNotes(bookHash?: string): Promise<Note[]> {
    if (!isTauriRuntime()) return []
    return invoke<Note[]>('list_notes', { bookHash: bookHash ?? null })
  },

  async createNote(input: CreateNoteInput): Promise<Note> {
    return invoke<Note>('create_note', { input })
  },

  async updateNote(input: UpdateNoteInput): Promise<Note> {
    return invoke<Note>('update_note', { input })
  },

  async deleteNote(id: string): Promise<void> {
    await invoke('delete_note', { id })
  },

  async listVocab(): Promise<GlobalVocab[]> {
    if (!isTauriRuntime()) return []
    return invoke<GlobalVocab[]>('list_vocab')
  },

  async upsertVocab(input: UpsertVocabInput): Promise<GlobalVocab> {
    return invoke<GlobalVocab>('upsert_vocab', { input })
  },

  async deleteVocab(id: string): Promise<void> {
    await invoke('delete_vocab', { id })
  },

  async listReadingOverrides(bookHash: string): Promise<ReadingOverride[]> {
    if (!isTauriRuntime()) return []
    return invoke<ReadingOverride[]>('list_reading_overrides', { bookHash })
  },

  async upsertReadingOverride(
    bookHash: string,
    surface: string,
    customReading: string
  ): Promise<ReadingOverride> {
    return invoke<ReadingOverride>('upsert_reading_override', {
      bookHash,
      surface,
      customReading,
    })
  },

  async deleteReadingOverride(bookHash: string, surface: string): Promise<void> {
    await invoke('delete_reading_override', { bookHash, surface })
  },

  async listBookmarks(bookHash: string): Promise<Bookmark[]> {
    if (!isTauriRuntime()) return []
    return invoke<Bookmark[]>('list_bookmarks', { bookHash })
  },

  async createBookmark(input: CreateBookmarkInput): Promise<Bookmark> {
    return invoke<Bookmark>('create_bookmark', { input })
  },

  async updateBookmark(input: UpdateBookmarkInput): Promise<Bookmark> {
    return invoke<Bookmark>('update_bookmark', { input })
  },

  async deleteBookmark(id: string): Promise<void> {
    await invoke('delete_bookmark', { id })
  },

  async tokenizeText(bookHash: string | null, text: string): Promise<JpToken[]> {
    if (!isTauriRuntime()) return []
    return invoke<JpToken[]>('tokenize_text', { bookHash, text })
  },

  async lookupDictionary(query: string): Promise<DictLookupResult> {
    if (!isTauriRuntime()) {
      return { query, matchedLength: 0, entries: [], globalVocab: null }
    }
    return invoke<DictLookupResult>('lookup_dictionary', { query })
  },

  async listManagedDictionaries(): Promise<ManagedDictionaryStatus[]> {
    if (!isTauriRuntime()) {
      return [
        {
          packId: 'jmdict_en',
          name: 'JMdict (English)',
          description:
            'Standard Japanese–English definitions from EDRDG (includes ~10,000 common proper names).',
          installed: false,
          revision: null,
          releaseTag: null,
          latestReleaseTag: null,
          updateAvailable: false,
          termCount: 0,
          updatedAt: null,
        },
      ]
    }
    return invoke<ManagedDictionaryStatus[]>('list_managed_dictionaries')
  },

  async checkDictionaryUpdates(): Promise<ManagedDictionaryStatus[]> {
    if (!isTauriRuntime()) return this.listManagedDictionaries()
    return invoke<ManagedDictionaryStatus[]>('check_dictionary_updates')
  },

  async downloadManagedDictionary(packId: string): Promise<ManagedDictionaryStatus> {
    return invoke<ManagedDictionaryStatus>('download_managed_dictionary', { packId })
  },

  async removeManagedDictionary(packId: string): Promise<void> {
    await invoke('remove_managed_dictionary', { packId })
  },

  async getNlpStatus(): Promise<NlpStatus> {
    if (!isTauriRuntime()) {
      return { vibratoLoaded: true, dictionaryCount: 0, totalTerms: 0 }
    }
    return invoke<NlpStatus>('get_nlp_status')
  },

  async saveExportFile(defaultName: string, extension: string, content: string): Promise<boolean> {
    if (!isTauriRuntime()) {
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = defaultName
      a.click()
      URL.revokeObjectURL(url)
      return true
    }
    return invoke<boolean>('export_text_file', { defaultName, extension, content })
  },

  async saveBinaryFile(
    defaultName: string,
    extension: string,
    bytes: Uint8Array,
    mimeType = 'application/octet-stream'
  ): Promise<boolean> {
    if (!isTauriRuntime()) {
      const copy = new ArrayBuffer(bytes.byteLength)
      new Uint8Array(copy).set(bytes)
      const blob = new Blob([copy], { type: mimeType })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = defaultName
      a.click()
      URL.revokeObjectURL(url)
      return true
    }
    const dataBase64 = uint8ArrayToBase64(bytes)
    return invoke<boolean>('export_binary_file', { defaultName, extension, dataBase64 })
  },
}
