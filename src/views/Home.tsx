import { useMemo, useState, type FormEvent } from 'react'
import { go } from '../App.tsx'
import { Board } from '../components/Board.tsx'
import { forgetProfile, loadImportSettings, startImport, stopImport, switchProfile, useStore } from '../lib/store.ts'
import type { Site, Speed } from '../types.ts'

const SPEEDS: Speed[] = ['bullet', 'blitz', 'rapid', 'classical', 'daily']
const SITE_NAME: Record<Site, string> = { lichess: 'Lichess', chesscom: 'Chess.com' }

// 1. e4 e5 2. d3 Qg5?? and the bishop on c1 says thank you.
const HERO_FEN = 'rnb1kbnr/pppp1ppp/8/4p1q1/4P3/3P4/PPP2PPP/RNBQKBNR w KQkq - 1 3'
const HERO_ARROWS = [
  { from: 'c1', to: 'g5', color: 'green' as const },
  { from: 'g5', color: 'red' as const },
]

function ImportForm({ compact }: { compact?: boolean }) {
  const { profile } = useStore()
  const saved = useMemo(loadImportSettings, [])
  const [site, setSite] = useState<Site>(profile?.site ?? 'lichess')
  const [username, setUsername] = useState(profile?.username ?? '')
  const [max, setMax] = useState(saved.max)
  const [speeds, setSpeeds] = useState<Speed[]>(saved.speeds)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const name = username.trim()
    if (!name || !speeds.length) return
    void startImport({ site, username: name }, { max, speeds })
    if (!compact) go('train')
  }

  const available = site === 'lichess' ? SPEEDS : SPEEDS.filter((s) => s !== 'classical')

  return (
    <form className="import" onSubmit={submit}>
      {!compact && (
        <>
          <div className="seg" role="radiogroup" aria-label="Chess site">
            {(['lichess', 'chesscom'] as Site[]).map((s) => (
              <button type="button" key={s} role="radio" aria-checked={site === s} className={site === s ? 'on' : ''} onClick={() => setSite(s)}>
                {SITE_NAME[s]}
              </button>
            ))}
          </div>
          <input
            className="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={`Your ${SITE_NAME[site]} username`}
            aria-label="Username"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            autoFocus
          />
        </>
      )}
      <div className="import-row">
        <label>
          Games
          <select value={max} onChange={(e) => setMax(Number(e.target.value))}>
            {[25, 50, 100, 200, 500].map((n) => (
              <option key={n} value={n}>
                Last {n}
              </option>
            ))}
          </select>
        </label>
        <div className="chips" aria-label="Time controls">
          {available.map((s) => (
            <button
              type="button"
              key={s}
              className={speeds.includes(s) ? 'chip on' : 'chip'}
              aria-pressed={speeds.includes(s)}
              onClick={() => setSpeeds(speeds.includes(s) ? speeds.filter((x) => x !== s) : [...speeds, s])}
            >
              {s}
            </button>
          ))}
        </div>
      </div>
      <button className="btn primary big" disabled={!username.trim() || !speeds.length}>
        {compact ? 'Check for new games' : 'Find my blunders'}
      </button>
    </form>
  )
}

function Landing() {
  const { job } = useStore()
  return (
    <div className="landing">
      <section className="hero">
        <h1>
          You hung it.
          <br />
          <em>Now find the move.</em>
        </h1>
        <p className="lede">
          Hung Queen turns the mistakes from your own Lichess and Chess.com games into puzzles, and brings back the ones you keep
          missing. Free, no account, no sign-up: type a username and play.
        </p>
        <ImportForm />
        {job?.phase === 'error' && <p className="note bad">{job.error}</p>}
        <p className="fine">Only public games are read. The analysis runs in this browser tab.</p>
      </section>
      <aside className="hero-board">
        <Board fen={HERO_FEN} orientation="w" arrows={HERO_ARROWS} />
        <p className="caption">After 2… Qg5?? White to play.</p>
      </aside>
      <section className="how">
        <div>
          <b>1</b>
          <h3>Type your username</h3>
          <p>Your recent games are fetched straight from the site's public API.</p>
        </div>
        <div>
          <b>2</b>
          <h3>Stockfish finds the moments</h3>
          <p>Every mistake and blunder becomes a position: what should you have played?</p>
        </div>
        <div>
          <b>3</b>
          <h3>Drill until it sticks</h3>
          <p>Misses come back soon, clean solves fade away, and Insights show what you keep doing wrong.</p>
        </div>
      </section>
    </div>
  )
}

function Player() {
  const { profile, games, puzzles, progress, job } = useStore()
  const [confirming, setConfirming] = useState(false)
  if (!profile) return null
  const working = job && (job.phase === 'fetching' || job.phase === 'analyzing')
  const now = Date.now()
  const due = puzzles.filter((p) => progress[p.id] && progress[p.id].due <= now).length
  const fresh = puzzles.filter((p) => !progress[p.id]).length
  const local = games.filter((g) => g.analyzedBy === 'local').length

  return (
    <div className="player">
      <section className="card">
        <p className="eyebrow">{SITE_NAME[profile.site]}</p>
        <h1>{profile.username}</h1>
        <div className="stats">
          <div>
            <b>{games.length}</b>
            <span>games analysed</span>
          </div>
          <div>
            <b>{puzzles.length}</b>
            <span>puzzles</span>
          </div>
          <div>
            <b>{due}</b>
            <span>due for review</span>
          </div>
          <div>
            <b>{fresh}</b>
            <span>not tried yet</span>
          </div>
        </div>
        <button className="btn primary big" onClick={() => go('train')} disabled={!puzzles.length}>
          {puzzles.length ? 'Train' : working ? 'Looking for puzzles…' : 'No puzzles yet'}
        </button>
      </section>

      <section className="card">
        <h2>Games</h2>
        {working ? (
          <div className="job" role="status">
            <p>
              {job.phase === 'fetching'
                ? `Fetching games from ${SITE_NAME[profile.site]}… ${job.fetched || ''}`
                : `Analysing game ${Math.min(job.analyzed + 1, job.total)} of ${job.total}. ${job.newPuzzles} new puzzles so far.`}
            </p>
            <div className="meter">
              <div style={{ width: `${job.total ? (job.analyzed / job.total) * 100 : 3}%` }} />
            </div>
            <button className="btn" onClick={stopImport}>
              Stop
            </button>
          </div>
        ) : (
          <>
            {job?.phase === 'done' && (
              <p className="note good">
                {job.total
                  ? `Analysed ${job.analyzed} new games and found ${job.newPuzzles} puzzles.`
                  : `No new games among your last ${job.fetched}.`}
              </p>
            )}
            {job?.phase === 'error' && <p className="note bad">{job.error}</p>}
            <ImportForm compact />
          </>
        )}
        {local > 0 && (
          <p className="fine">
            {local} of {games.length} games had no server analysis and were analysed by Stockfish in this browser.
          </p>
        )}
      </section>

      <section className="card quiet">
        <button className="btn" onClick={switchProfile}>
          Switch player
        </button>
        {confirming ? (
          <>
            <button className="btn danger" onClick={() => void forgetProfile()}>
              Yes, delete everything for {profile.username}
            </button>
            <button className="btn" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button className="btn" onClick={() => setConfirming(true)}>
            Delete my data
          </button>
        )}
        <p className="fine">Puzzles and progress are stored in this browser only. Switching player keeps them for next time.</p>
      </section>
    </div>
  )
}

export function Home() {
  const { profile } = useStore()
  return profile ? <Player /> : <Landing />
}
