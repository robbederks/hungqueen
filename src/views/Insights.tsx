import { useMemo } from 'react'
import { PIECE_NAME } from '../lib/chessutil.ts'
import { MASTERED_DAYS, streak } from '../lib/srs.ts'
import { useStore } from '../lib/store.ts'
import type { Game } from '../types.ts'

interface Row {
  label: string
  value: number
  detail: string
}

function Bars({ rows, tone, format }: { rows: Row[]; tone: 'bad' | 'good' | 'plain'; format: (v: number) => string }) {
  const max = Math.max(...rows.map((r) => r.value), 0.0001)
  if (!rows.length) return <p className="fine">Not enough games yet.</p>
  return (
    <ul className="bars">
      {rows.map((r) => (
        <li key={r.label} title={r.detail}>
          <span className="bars-label">{r.label}</span>
          <span className="bars-track">
            <span className={`bars-fill ${tone}`} style={{ width: `${(r.value / max) * 100}%` }} />
          </span>
          <span className="bars-value">{format(r.value)}</span>
        </li>
      ))}
    </ul>
  )
}

const errors = (g: Game) => (g.stats ? g.stats.mistakes + g.stats.blunders : 0)

export function Insights() {
  const { games, puzzles, progress } = useStore()

  const d = useMemo(() => {
    const analysed = games.filter((g) => g.stats)
    const prog = Object.values(progress)
    const attempts = prog.flatMap((p) => p.history)

    const themeCount = new Map<string, number>()
    for (const p of puzzles) for (const t of p.themes) themeCount.set(t, (themeCount.get(t) ?? 0) + 1)
    const themes: Row[] = [...themeCount]
      .sort((a, b) => b[1] - a[1])
      .map(([label, value]) => ({ label, value, detail: `${value} of ${puzzles.length} puzzles` }))

    const byOpening = new Map<string, { games: number; errors: number }>()
    for (const g of analysed) {
      const o = byOpening.get(g.opening) ?? { games: 0, errors: 0 }
      o.games++
      o.errors += errors(g)
      byOpening.set(g.opening, o)
    }
    const minGames = analysed.length >= 40 ? 3 : 2
    const openings: Row[] = [...byOpening]
      .filter(([name, o]) => o.games >= minGames && name !== 'Unknown')
      .map(([label, o]) => ({ label, value: o.errors / o.games, detail: `${o.errors} mistakes and blunders in ${o.games} games` }))
      .sort((a, b) => b.value - a.value)
    const half = Math.min(5, Math.floor(openings.length / 2))

    const hours = Array.from({ length: 24 }, () => ({ games: 0, errors: 0 }))
    for (const g of analysed) {
      const h = new Date(g.date).getHours()
      hours[h].games++
      hours[h].errors += errors(g)
    }

    const pieces: Row[] = ['q', 'r', 'b', 'n', 'k', 'p']
      .map((p) => {
        const moves = analysed.reduce((n, g) => n + (g.stats!.pieceMoves[p] ?? 0), 0)
        const bad = analysed.reduce((n, g) => n + (g.stats!.pieceErrors[p] ?? 0), 0)
        return { label: PIECE_NAME[p], value: moves ? (bad / moves) * 100 : 0, detail: `${bad} mistakes and blunders in ${moves} moves` }
      })
      .sort((a, b) => b.value - a.value)

    const phases: Row[] = (['opening', 'middlegame', 'endgame'] as const).map((ph) => {
      const n = puzzles.filter((p) => p.phase === ph).length
      return { label: ph[0].toUpperCase() + ph.slice(1), value: n, detail: `${n} of ${puzzles.length} puzzles` }
    })

    const timed = puzzles.filter((p) => p.clock !== undefined)
    const rushed = timed.filter((p) => p.clock! < 20).length

    return {
      analysed,
      themes,
      dangerous: openings.slice(0, half),
      safe: openings.slice(-half).reverse(),
      hours,
      pieces,
      phases,
      rushed: timed.length ? rushed / timed.length : null,
      perGame: analysed.length ? analysed.reduce((n, g) => n + errors(g), 0) / analysed.length : 0,
      accuracy: attempts.length ? attempts.filter(([, ok]) => ok).length / attempts.length : null,
      attempts: attempts.length,
      streak: streak(prog),
      mastered: prog.filter((p) => p.intervalDays >= MASTERED_DAYS).length,
    }
  }, [games, puzzles, progress])

  if (!d.analysed.length) {
    return (
      <div className="empty card">
        <h1>No insights yet</h1>
        <p>Import some games first; the numbers fill in as they are analysed.</p>
      </div>
    )
  }

  const maxHour = Math.max(...d.hours.map((h) => (h.games ? h.errors / h.games : 0)), 0.0001)
  const one = (v: number) => v.toFixed(1)

  return (
    <div className="insights">
      <section className="stats wide">
        <div>
          <b>{d.analysed.length}</b>
          <span>games analysed</span>
        </div>
        <div>
          <b>{puzzles.length}</b>
          <span>puzzles</span>
        </div>
        <div>
          <b>{one(d.perGame)}</b>
          <span>mistakes and blunders per game</span>
        </div>
        <div>
          <b>{d.accuracy === null ? '–' : `${Math.round(d.accuracy * 100)}%`}</b>
          <span>solved cleanly ({d.attempts} {d.attempts === 1 ? 'attempt' : 'attempts'})</span>
        </div>
        <div>
          <b>{d.streak}d</b>
          <span>training streak</span>
        </div>
        <div>
          <b>{d.mastered}</b>
          <span>puzzles mastered</span>
        </div>
      </section>

      <section className="card">
        <h2>What you keep missing</h2>
        <p className="sub">Puzzles by theme. A puzzle can carry more than one.</p>
        <Bars rows={d.themes} tone="bad" format={String} />
      </section>

      <section className="card">
        <h2>Blunder o'clock</h2>
        <p className="sub">Mistakes and blunders per game, by the hour the game was played (your local time).</p>
        <div className="hours">
          {d.hours.map((h, i) => {
            const v = h.games ? h.errors / h.games : 0
            return (
              <div key={i} className="hour" title={h.games ? `${i}:00 · ${one(v)} per game over ${h.games} games` : `${i}:00 · no games`}>
                <span className="hour-plot">
                  <span className={h.games ? 'hour-bar' : 'hour-bar none'} style={{ height: `${h.games ? Math.max(4, (v / maxHour) * 100) : 2}%` }} />
                </span>
                <span className="hour-label">{i % 3 === 0 ? i : ''}</span>
              </div>
            )
          })}
        </div>
      </section>

      <section className="card">
        <h2>Dangerous openings</h2>
        <p className="sub">Most mistakes and blunders per game.</p>
        <Bars rows={d.dangerous} tone="bad" format={one} />
      </section>

      <section className="card">
        <h2>Safe openings</h2>
        <p className="sub">Fewest mistakes and blunders per game.</p>
        <Bars rows={d.safe} tone="good" format={one} />
      </section>

      <section className="card">
        <h2>Pieces you blunder with</h2>
        <p className="sub">Mistakes and blunders per 100 moves made with each piece.</p>
        <Bars rows={d.pieces} tone="plain" format={one} />
      </section>

      <section className="card">
        <h2>When in the game</h2>
        <p className="sub">
          Puzzles by phase.
          {d.rushed !== null && ` ${Math.round(d.rushed * 100)}% of your mistakes came with under 20 seconds on the clock.`}
        </p>
        <Bars rows={d.phases} tone="plain" format={String} />
      </section>
    </div>
  )
}
