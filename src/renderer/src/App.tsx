import { useEffect } from 'react'
import { TitleBar, WindowButtons } from './components/TitleBar'
import { UpdateBanner } from './components/UpdateBanner'
import { Challenges } from './pages/Challenges'
import { FreeSession } from './pages/FreeSession'
import { History } from './pages/History'
import { Library } from './pages/Library'
import { MemorySession } from './pages/MemorySession'
import { Practice } from './pages/Practice'
import { Review } from './pages/Review'
import { Session } from './pages/Session'
import { Settings } from './pages/Settings'
import { Stats } from './pages/Stats'
import { Viewer } from './pages/Viewer'
import { useApp } from './store'
import { ValueFilter } from './components/ReferenceTools'

export function App() {
  const loaded = useApp((s) => s.loaded)
  const view = useApp((s) => s.view)
  const float = useApp((s) => s.float)
  const theme = useApp((s) => s.settings.theme)
  const toast = useApp((s) => s.toast)
  const run = useApp((s) => s.run)
  const free = useApp((s) => s.free)

  const uiScale = useApp((s) => s.settings.uiScale)

  useEffect(() => {
    void useApp.getState().init()
  }, [])

  useEffect(() => {
    if (loaded) void window.api.setZoom(uiScale)
  }, [loaded, uiScale])

  // Ctrl + / Ctrl - / Ctrl 0: interface size, like a browser.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey) return
      const step = e.key === '=' || e.key === '+' ? 0.1 : e.key === '-' ? -0.1 : e.key === '0' ? 0 : null
      if (step === null) return
      e.preventDefault()
      const { settings, updateSettings, notify } = useApp.getState()
      const next = step === 0 ? 1 : Math.round(Math.min(1.5, Math.max(0.8, settings.uiScale + step)) * 10) / 10
      updateSettings({ uiScale: next })
      notify(`Interface size ${Math.round(next * 100)}%`)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    }
    apply()
    const mq = matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme])

  if (!loaded) return <div className="h-full bg-bg" />

  const fullBleed = view.name === 'session' || view.name === 'viewer'

  let page: React.ReactNode
  switch (view.name) {
    case 'practice':
      page = <Practice />
      break
    case 'library':
      page = <Library key={view.folderId ?? 'top'} folderId={view.folderId} />
      break
    case 'viewer':
      page = <Viewer entryId={view.entryId} />
      break
    case 'challenges':
      page = <Challenges challengeId={view.challengeId} />
      break
    case 'stats':
      page = <Stats />
      break
    case 'history':
      page = <History key={view.day ?? 'all'} day={view.day} />
      break
    case 'settings':
      page = <Settings />
      break
    case 'session':
      page = free ? <FreeSession /> : run?.memory ? <MemorySession /> : <Session />
      break
    case 'review':
      page = <Review key={`${view.sessionId}:${view.pose ?? 0}`} sessionId={view.sessionId} pose={view.pose} />
      break
  }

  return (
    <div className="flex h-full flex-col">
      {float.on ? null : fullBleed ? (
        <header className="drag flex h-9 shrink-0 items-stretch justify-end bg-bg">
          <WindowButtons />
        </header>
      ) : (
        <TitleBar />
      )}
      <main className={`min-h-0 flex-1 ${fullBleed || view.name === 'review' ? 'overflow-hidden' : 'overflow-y-auto'}`}>{page}</main>
      <UpdateBanner />
      <ValueFilter />
      {toast && (
        <div
          role="status"
          className={`fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-md bg-raised py-2.5 pl-4 text-ink shadow-[0_8px_30px_rgba(0,0,0,0.35)] ring-1 ring-line ${
            toast.action ? 'pr-2' : 'pointer-events-none pr-4'
          }`}
        >
          {toast.text}
          {toast.action && (
            <button
              type="button"
              onClick={() => {
                toast.action!.run()
                useApp.getState().dismissToast()
              }}
              className="h-7 rounded px-2.5 font-semibold text-blue hover:bg-line"
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
