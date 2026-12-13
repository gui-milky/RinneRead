import { describe, expect, it } from 'vitest'
import {
  INITIAL_NAVIGATION_STATE,
  navigationReducer,
} from '@/state/NavigationContext'

describe('navigationReducer', () => {
  it('tracks previousWorkspace only across primary tabs', () => {
    const notesState = navigationReducer(INITIAL_NAVIGATION_STATE, {
      type: 'set_workspace',
      workspace: 'notes',
    })
    expect(notesState.workspace).toBe('notes')
    expect(notesState.previousWorkspace).toBe('library')

    const readerState = navigationReducer(notesState, {
      type: 'set_workspace',
      workspace: 'reader',
    })
    expect(readerState.workspace).toBe('reader')
    expect(readerState.previousWorkspace).toBe('notes')

    const vocabState = navigationReducer(readerState, {
      type: 'set_workspace',
      workspace: 'vocab',
    })
    expect(vocabState.workspace).toBe('vocab')
    expect(vocabState.previousWorkspace).toBe('notes')
  })

  it('opens settings with optional section and returns to previousWorkspace on close', () => {
    const onVocab = navigationReducer(INITIAL_NAVIGATION_STATE, {
      type: 'set_workspace',
      workspace: 'vocab',
    })
    const settingsState = navigationReducer(onVocab, {
      type: 'open_settings',
      section: 'vocabulary',
    })
    expect(settingsState.workspace).toBe('settings')
    expect(settingsState.previousWorkspace).toBe('vocab')
    expect(settingsState.settingsSection).toBe('vocabulary')

    const closed = navigationReducer(settingsState, { type: 'close_settings' })
    expect(closed.workspace).toBe('vocab')
  })

  it('opens a book with optional jump CFI and clears pendingJumpCfi cleanly', () => {
    const opened = navigationReducer(INITIAL_NAVIGATION_STATE, {
      type: 'open_book',
      bookHash: 'book-123',
      jumpCfi: 'epubcfi(/6/4!/4/2)',
    })
    expect(opened.workspace).toBe('reader')
    expect(opened.activeBookHash).toBe('book-123')
    expect(opened.pendingJumpCfi).toBe('epubcfi(/6/4!/4/2)')

    const cleared = navigationReducer(opened, { type: 'clear_pending_jump' })
    expect(cleared.activeBookHash).toBe('book-123')
    expect(cleared.pendingJumpCfi).toBeNull()
  })
})
