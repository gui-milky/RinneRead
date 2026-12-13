import type { ReactNode } from 'react'
import { ToastProvider } from './ToastContext'
import { PreferencesProvider } from './PreferencesContext'
import { NavigationProvider } from './NavigationContext'
import { LibraryProvider } from './LibraryContext'
import { NotesProvider } from './NotesContext'
import { VocabProvider } from './VocabContext'

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <PreferencesProvider>
        <NavigationProvider>
          <LibraryProvider>
            <NotesProvider>
              <VocabProvider>{children}</VocabProvider>
            </NotesProvider>
          </LibraryProvider>
        </NavigationProvider>
      </PreferencesProvider>
    </ToastProvider>
  )
}
