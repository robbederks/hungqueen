import { useEffect, useState } from 'react'
import { useStore } from './lib/store.ts'
import { Home } from './views/Home.tsx'
import { Insights } from './views/Insights.tsx'
import { Train } from './views/Train.tsx'

type Route = 'home' | 'train' | 'insights'

function currentRoute(): Route {
  const h = location.hash.replace(/^#\/?/, '')
  return h === 'train' || h === 'insights' ? h : 'home'
}

export function go(route: Route) {
  location.hash = route === 'home' ? '/' : `/${route}`
}

export function Logo() {
  return (
    <span className="logo">
      hung
      <svg className="logo-queen" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="3" cy="7" r="2" />
        <circle cx="8.5" cy="4.5" r="2" />
        <circle cx="15.5" cy="4.5" r="2" />
        <circle cx="21" cy="7" r="2" />
        <path d="M3 9l3.2 9h11.6L21 9l-4.2 5.2L15.5 6.5 12 13.5 8.5 6.5 7.2 14.2z" />
        <rect x="5.5" y="19" width="13" height="2.6" rx="1.3" />
      </svg>
      queen
    </span>
  )
}

export default function App() {
  const { ready, profile, job, puzzles } = useStore()
  const [route, setRoute] = useState<Route>(currentRoute)

  useEffect(() => {
    const onHash = () => setRoute(currentRoute())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  if (!ready) return null
  const view = profile ? route : 'home'
  const working = job && (job.phase === 'fetching' || job.phase === 'analyzing')

  return (
    <>
      <header className="nav">
        <a href="#/" className="nav-logo" aria-label="Hung Queen home">
          <Logo />
        </a>
        {profile && (
          <nav>
            <a href="#/train" className={view === 'train' ? 'on' : ''}>
              Train
            </a>
            <a href="#/insights" className={view === 'insights' ? 'on' : ''}>
              Insights
            </a>
            <a href="#/" className={view === 'home' ? 'on' : ''}>
              {profile.username}
            </a>
          </nav>
        )}
      </header>

      {working && view !== 'home' && (
        <div className="jobstrip" role="status">
          {job.phase === 'fetching'
            ? `Fetching games… ${job.fetched || ''}`
            : `Analysing game ${Math.min(job.analyzed + 1, job.total)} of ${job.total} · ${puzzles.length} puzzles so far`}
          <div className="jobstrip-bar" style={{ width: `${job.total ? (job.analyzed / job.total) * 100 : 3}%` }} />
        </div>
      )}

      <main>
        {view === 'home' && <Home />}
        {view === 'train' && <Train />}
        {view === 'insights' && <Insights />}
      </main>

      <footer className="foot">
        Runs entirely in your browser: your games are analysed on your own machine and nothing is uploaded. Not affiliated with
        Lichess or Chess.com. Free and open source:{' '}
        <a href="https://github.com/robbederks/hungqueen" target="_blank" rel="noreferrer">
          source on GitHub
        </a>
        .
      </footer>
    </>
  )
}
