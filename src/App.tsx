import { AppProviders } from '@/state/AppProviders'
import { useNavigation } from '@/state/NavigationContext'
import { AppHeader } from '@/components/layout/AppHeader'
import { SideNav } from '@/components/layout/SideNav'
import { LibraryView } from '@/components/library/LibraryView'
import { ReaderStudio } from '@/components/reader/ReaderStudio'
import { NotesGridHub } from '@/components/notes/NotesGridHub'
import { VocabManagerView } from '@/components/vocab/VocabManagerView'
import { SettingsView } from '@/components/settings/SettingsView'

function AppShell() {
  const { workspace } = useNavigation()

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden">
      {workspace === 'reader' ? (
        <ReaderStudio />
      ) : (
        <>
          <AppHeader />
          <div className="flex-1 flex min-h-0 overflow-hidden">
            <SideNav />
            {workspace === 'library' && <LibraryView />}
            {workspace === 'notes' && <NotesGridHub />}
            {workspace === 'vocab' && <VocabManagerView />}
            {workspace === 'settings' && <SettingsView />}
          </div>
        </>
      )}
    </div>
  )
}

export function App() {
  return (
    <AppProviders>
      <AppShell />
    </AppProviders>
  )
}

export default App
