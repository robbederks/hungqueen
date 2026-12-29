import { Chess, type Move } from 'chess.js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Board, type Arrow } from '../components/Board.tsx'
import { flipScore, PIECE_VALUE, playUci, uciOf, winPct } from '../lib/chessutil.ts'
import { pool } from '../lib/engine.ts'
import { explainPuzzle, type Aftermath } from '../lib/explain.ts'
import { recordResult, useStore } from '../lib/store.ts'
import type { Phase, Progress, Puzzle, Speed, Theme } from '../types.ts'

// ------------------------------------------------------------------ filters

interface Filters {
  mode: 'smart' | 'random'
  speed: Speed | 'all'
  theme: Theme | 'all'
  phase: Phase | 'all'
  days: number
  blundersOnly: boolean
  noTimeTrouble: boolean
}

const DEFAULTS: Filters = { mode: 'smart', speed: 'all', theme: 'all', phase: 'all', days: 0, blundersOnly: false, noTimeTrouble: false }
const FILTER_KEY = 'hungqueen.filters'
const TIME_TROUBLE_SECONDS = 20

function loadFilters(): Filters {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(FILTER_KEY) ?? '{}') }
  } catch {
    return DEFAULTS
  }
}

function matches(p: Puzzle, f: Filters, now: number) {
  if (f.speed !== 'all' && p.speed !== f.speed) return false
  if (f.theme !== 'all' && !p.themes.includes(f.theme)) return false
  if (f.phase !== 'all' && p.phase !== f.phase) return false
  if (f.days && p.date < now - f.days * 86_400_000) return false
  if (f.blundersOnly && p.severity !== 'blunder') return false
  if (f.noTimeTrouble && p.clock !== undefined && p.clock < TIME_TROUBLE_SECONDS) return false
  return true
}

function pickNext(list: Puzzle[], progress: Record<string, Progress>, mode: Filters['mode'], skip: string | null): Puzzle | null {
  const rest = list.filter((p) => p.id !== skip)
  if (!rest.length) return null
  if (mode === 'random') return rest[Math.floor(Math.random() * rest.length)]
  const now = Date.now()
  const due = rest.filter((p) => progress[p.id] && progress[p.id].due <= now).sort((a, b) => progress[a.id].due - progress[b.id].due)
  if (due.length) return due[0]
  return rest.find((p) => !progress[p.id]) ?? null
}

// ------------------------------------------------------------------ helpers

const NO_ARROWS: Arrow[] = []
const pct = (n: number) => `${Math.round(n)}%`
const when = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

// ------------------------------------------------------------------ eval bar

/**
 * Your side is at the bottom, like the board. Blank while solving: the evaluation would give the puzzle away.
 * Afterwards it shows your winning chances in the best line (fill and green marker) and in your line (red marker).
 */
function EvalBar({ color, best, played, revealed }: { color: 'w' | 'b'; best: number; played: number; revealed: boolean }) {
  const mine = color === 'w' ? 'white' : 'black'
  const label = revealed
    ? `Winning chances: ${pct(best)} in the best line, ${pct(played)} in your line`
    : 'Evaluation hidden until the puzzle is solved'
  // Keep the two labels from sitting on top of each other when the lines are close.
  const gap = Math.abs(best - played) < 7
  return (
    <div className={`evalbar ${mine} ${revealed ? '' : 'hidden'}`} role="img" aria-label={label} title={label}>
      <div className="evalbar-fill" style={{ height: `${revealed ? best : 50}%` }} />
      {revealed && (
        <>
          <span className="evalbar-mark best" style={{ bottom: `${Math.min(96, best + (gap ? 3.5 : 0))}%` }}>
            {Math.round(best)}
          </span>
          <span className="evalbar-mark played" style={{ bottom: `${Math.max(4, played - (gap ? 3.5 : 0))}%` }}>
            {Math.round(played)}
          </span>
        </>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ material

const START_COUNT: Record<string, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 }
const GLYPH: Record<string, string> = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛' }

function material(fen: string) {
  const count = { w: {} as Record<string, number>, b: {} as Record<string, number> }
  for (const ch of fen.split(' ')[0]) {
    const t = ch.toLowerCase()
    if (!(t in START_COUNT)) continue
    const side = ch === t ? 'b' : 'w'
    count[side][t] = (count[side][t] ?? 0) + 1
  }
  const points = (c: Record<string, number>) => Object.entries(c).reduce((n, [t, k]) => n + PIECE_VALUE[t] * k, 0)
  return { count, points: { w: points(count.w), b: points(count.b) } }
}

/** One side's line above or below the board: what it has captured, its material in points, and its lead. */
function MaterialRow({ fen, side, label }: { fen: string; side: 'w' | 'b'; label: string }) {
  const m = material(fen)
  const them = side === 'w' ? 'b' : 'w'
  // Pieces missing from the other side are the ones this side has taken.
  const taken = ['q', 'r', 'b', 'n', 'p'].flatMap((t) => Array.from({ length: Math.max(0, START_COUNT[t] - (m.count[them][t] ?? 0)) }, () => t))
  const lead = m.points[side] - m.points[them]
  return (
    <div className="material">
      <span className={`material-side ${side === 'w' ? 'white' : 'black'}`}>{label}</span>
      <span className={`material-taken ${them === 'w' ? 'white' : 'black'}`} aria-label={`captured: ${taken.map((t) => GLYPH[t]).join(' ') || 'nothing'}`}>
        {taken.map((t) => GLYPH[t] + '\uFE0E').join('')}
      </span>
      <span className="material-points">
        {m.points[side]} points{lead > 0 && <b> +{lead}</b>}
      </span>
    </div>
  )
}

// ------------------------------------------------------------------ play it out

type Track = 'played' | 'best'

/** Move numbers for a line that starts from `fen`: "14. Bb5", "Bxf3", "15. gxf3", ... */
function labels(fen: string, line: Move[]): string[] {
  const parts = fen.split(' ')
  let n = Number(parts[5]) || 1
  let white = parts[1] === 'w'
  return line.map((m, i) => {
    const text = white ? `${n}. ${m.san}` : i === 0 ? `${n}… ${m.san}` : m.san
    if (!white) n++
    white = !white
    return text
  })
}

/** The strip under the board: winning chances along both lines, a slider, and the moves at each step. */
function Playout({
  fen,
  lines,
  chances,
  step,
  onStep,
}: {
  fen: string
  lines: Record<Track, Move[]>
  chances: Record<Track, number[]> | null
  step: number
  onStep: (n: number) => void
}) {
  const last = Math.max(lines.played.length, lines.best.length)
  const cols = last + 1
  const [playing, setPlaying] = useState(false)

  // Autoplay: one move a second, stopping at the end.
  useEffect(() => {
    if (!playing) return
    if (step >= last) return setPlaying(false)
    const t = window.setTimeout(() => onStep(step + 1), 1000)
    return () => clearTimeout(t)
  }, [playing, step, last, onStep])

  const togglePlay = () => {
    if (!playing && step >= last) onStep(0)
    setPlaying(!playing)
  }
  const pick = (n: number) => {
    setPlaying(false)
    onStep(n)
  }

  // Graph geometry in percent of the plot; a little headroom so dots at 0% and 100% are not clipped.
  const left = (k: number) => ((k + 0.5) / cols) * 100
  const top = (v: number) => 10 + (100 - v) * 0.8
  const path = (values: number[]) => values.map((v, k) => `${k ? 'L' : 'M'}${left(k)} ${top(v)}`).join(' ')
  const text = { played: labels(fen, lines.played), best: labels(fen, lines.best) }
  const grid = { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }
  const clamp = (values: number[], k: number) => values[Math.min(k, values.length - 1)]

  const row = (track: Track) => (
    <div className={`playout-moves ${track}`} style={grid}>
      <button className={step === 0 ? 'on' : ''} onClick={() => pick(0)}>
        Start
      </button>
      {Array.from({ length: last }, (_, i) =>
        text[track][i] ? (
          <button key={i} className={step === i + 1 ? 'on' : step > i + 1 ? 'past' : ''} onClick={() => pick(i + 1)}>
            {text[track][i]}
          </button>
        ) : (
          <span key={i} />
        ),
      )}
    </div>
  )

  // Bring the strip into view when it appears, so the board and the slider can be used together.
  const root = useRef<HTMLElement>(null)
  useEffect(() => {
    root.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [])

  return (
    <section
      className="playout"
      ref={root}
      aria-label="Play it out"
    >
      <div className="playout-head">
        <h2>Play it out</h2>
        <span className="legend">
          <i className="bad" /> your move <i className="good" /> best move
        </span>
        <span className="playout-step">{step === 0 ? 'Puzzle position' : `${step} of ${last} moves in`} · ← → to step</span>
        <button className="btn small" onClick={togglePlay}>
          {playing ? 'Pause' : step >= last ? 'Replay' : 'Play'}
        </button>
      </div>

      <div
        className="playout-plot"
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          pick(Math.max(0, Math.min(last, Math.floor(((e.clientX - box.left) / box.width) * cols))))
        }}
      >
        <span className="playout-axis" style={{ top: `${top(100)}%` }}>
          100%
        </span>
        <span className="playout-axis" style={{ top: `${top(50)}%` }}>
          50%
        </span>
        <span className="playout-axis" style={{ top: `${top(0)}%` }}>
          0%
        </span>
        <div className="playout-cursor" style={{ left: `${(step / cols) * 100}%`, width: `${100 / cols}%` }} />
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Your winning chances along both lines">
          {[0, 50, 100].map((v) => (
            <line key={v} x1="0" x2="100" y1={top(v)} y2={top(v)} className={v === 50 ? 'mid' : 'edge'} />
          ))}
          {chances && (
            <>
              <path d={path(chances.played)} className="bad" />
              <path d={path(chances.best)} className="good" />
            </>
          )}
        </svg>
        {chances &&
          (['played', 'best'] as Track[]).flatMap((track) =>
            chances[track].map((v, k) => (
              <i
                key={track + k}
                className={`playout-dot ${track === 'best' ? 'good' : 'bad'}${k === Math.min(step, chances[track].length - 1) ? ' on' : ''}`}
                style={{ left: `${left(k)}%`, top: `${top(v)}%` }}
              />
            )),
          )}
        {chances &&
          (() => {
            const g = clamp(chances.best, step)
            const r = clamp(chances.played, step)
            // Labels sit above the green dot and below the red one, flipping or stepping aside when there is no room.
            const close = step > 0 && Math.abs(g - r) < 22
            const greenPos = close ? 'left' : g > 80 ? 'below' : 'above'
            const redPos = close ? 'right' : r < 20 ? 'above' : 'below'
            return (
              <>
                <span className={`playout-value good ${greenPos}`} style={{ left: `${left(step)}%`, top: `${top(g)}%` }}>
                  {pct(g)}
                </span>
                {step > 0 && (
                  <span className={`playout-value bad ${redPos}`} style={{ left: `${left(step)}%`, top: `${top(r)}%` }}>
                    {pct(r)}
                  </span>
                )}
              </>
            )
          })()}
        {!chances && <span className="playout-wait">Measuring both lines…</span>}
      </div>

      <input
        type="range"
        min={0}
        max={last}
        step={1}
        value={step}
        style={{ margin: `0 calc(${50 / cols}% - 10px)` }}
        onChange={(e) => pick(Number(e.target.value))}
        aria-label="Step through the lines"
      />
      {row('played')}
      {row('best')}
    </section>
  )
}

// ------------------------------------------------------------------ one puzzle

type Status = 'intro' | 'play' | 'checking' | 'wrong' | 'reveal' | 'done'
interface Note {
  tone: 'good' | 'bad' | 'info'
  text: string
}

function PuzzlePlayer({ puzzle, index, onNext }: { puzzle: Puzzle; index: string; onNext: () => void }) {
  const chess = useRef(new Chess(puzzle.fen))
  const [fen, setFen] = useState(puzzle.preFen ?? puzzle.fen)
  const [lastMove, setLastMove] = useState<string | undefined>()
  const [status, setStatus] = useState<Status>('intro')
  const [step, setStep] = useState(0)
  const [note, setNote] = useState<Note | null>(null)
  const [hint, setHint] = useState(false)
  const [compare, setCompare] = useState(false)
  /** After the solve: the two-board review instead of the puzzle. */
  const [reviewing, setReviewing] = useState(false)
  const clean = useRef(true)
  const recorded = useRef(false)
  const timers = useRef<number[]>([])
  const alive = useRef(true)

  const later = (ms: number, f: () => void) => {
    timers.current.push(window.setTimeout(f, ms))
  }

  useEffect(() => {
    alive.current = true
    later(450, () => {
      setFen(puzzle.fen)
      setLastMove(puzzle.oppMove)
      setStatus('play')
    })
    return () => {
      alive.current = false
      timers.current.forEach(clearTimeout)
      timers.current = []
    }
  }, [puzzle])

  const finish = useCallback(
    (n: Note) => {
      setStatus('done')
      setNote(n)
      setHint(false)
      if (!recorded.current) {
        recorded.current = true
        recordResult(puzzle, clean.current)
      }
      // Let the last move land, then open the review.
      later(1100, () => setReviewing(true))
    },
    [puzzle],
  )

  const sync = (uci?: string) => {
    setFen(chess.current.fen())
    setLastMove(uci)
  }

  /** The expected move was played at `at`: answer for the opponent or finish. */
  const advance = (at: number) => {
    setHint(false)
    if (at + 1 >= puzzle.line.length) {
      finish({ tone: 'good', text: clean.current ? 'Solved.' : 'Got there in the end.' })
      return
    }
    setStatus('intro')
    setNote({ tone: 'good', text: 'Right. Keep going.' })
    later(450, () => {
      playUci(chess.current, puzzle.line[at + 1])
      sync(puzzle.line[at + 1])
      setStep(at + 2)
      setStatus('play')
    })
  }

  const onMove = (from: string, to: string) => {
    if (status !== 'play') return
    const expected = puzzle.line[step]
    const piece = chess.current.get(from as never)
    const promotes = piece?.type === 'p' && (to[1] === '8' || to[1] === '1')
    const promotion = promotes ? (expected.startsWith(from + to) && expected[4] ? expected[4] : 'q') : undefined
    const uci = from + to + (promotion ?? '')
    const move = playUci(chess.current, uci)
    if (!move) return sync(lastMove)
    sync(uci)

    if (uci === expected || move.san.endsWith('#')) return advance(step)

    // Not the engine's first choice. It may still be fine, so ask.
    setStatus('checking')
    setNote({ tone: 'info', text: `Checking ${move.san}…` })
    const position = chess.current.fen()
    const over = chess.current.isGameOver()
    const verdict = over ? Promise.resolve(50) : pool.evaluate(position, 250_000, true).then((r) => winPct(flipScore(r.score)))
    verdict
      .then((wp) => {
        if (!alive.current) return
        if (wp >= puzzle.wpBest - 5) {
          finish({ tone: 'good', text: `${move.san} works too. The engine preferred ${puzzle.lineSan[step]}.` })
          return
        }
        clean.current = false
        setStatus('wrong')
        setNote({
          tone: 'bad',
          text:
            uci === puzzle.played && step === 0
              ? `${move.san} is what you played in the game. Try again.`
              : `${move.san} drops your winning chances to ${pct(wp)}. Try again.`,
        })
        later(900, () => {
          chess.current.undo()
          sync(step === 0 ? puzzle.oppMove : puzzle.line[step - 1])
          setStatus('play')
        })
      })
      .catch(() => {
        if (!alive.current) return
        chess.current.undo()
        sync(lastMove)
        setStatus('play')
        setNote({ tone: 'info', text: 'Could not check that move. Try again.' })
      })
  }

  const showSolution = () => {
    if (status !== 'play') return
    clean.current = false
    setStatus('reveal')
    setHint(false)
    setCompare(false)
    setNote({ tone: 'info', text: 'Here is the line.' })
    const rest = puzzle.line.slice(step)
    rest.forEach((uci, i) => {
      later(350 + i * 750, () => {
        playUci(chess.current, uci)
        sync(uci)
        if (i === rest.length - 1) finish({ tone: 'info', text: 'Solution shown. This one will come back soon.' })
      })
    })
  }

  const retry = () => {
    timers.current.forEach(clearTimeout)
    chess.current = new Chess(puzzle.fen)
    setFen(puzzle.fen)
    setLastMove(puzzle.oppMove)
    setStep(0)
    setNote(null)
    setCompare(false)
    setReviewing(false)
    setPlayStep(0)
    setStatus('play')
  }

  const toggleCompare = () => {
    if (status !== 'done') clean.current = false
    setPlayStep(0)
    setCompare((c) => !c)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(e.target.tagName)) return
      if ((e.key === 'Enter' || e.key === ' ') && status === 'done') {
        e.preventDefault()
        onNext()
      } else if (e.key === 'h' && status === 'play') {
        clean.current = false
        setHint(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [status, onNext])

  const arrows = useMemo<Arrow[]>(() => {
    if (compare) {
      // The worse the move you played, the fainter its arrow.
      const quality = 1 - Math.min(1, (puzzle.wpBest - puzzle.wpPlayed) / 50)
      const best: Arrow = { from: puzzle.line[0].slice(0, 2), to: puzzle.line[0].slice(2, 4), color: 'green', opacity: 1 }
      const mine: Arrow = { from: puzzle.played.slice(0, 2), to: puzzle.played.slice(2, 4), color: 'red', opacity: 0.45 + 0.45 * quality }
      return status === 'done' ? [mine, best] : [mine]
    }
    if (hint && status === 'play') return [{ from: puzzle.line[step].slice(0, 2), color: 'yellow' }]
    return []
  }, [compare, hint, status, step, puzzle])

  const done = status === 'done'

  // Once it is over, let the engine play on from both moves: that gives the explanation and the timeline.
  const [after, setAfter] = useState<Aftermath | null>(null)
  /** How many moves into the two lines the board is showing; 0 is the puzzle position. */
  const [playStep, setPlayStep] = useState(0)
  useEffect(() => {
    if (!done) return
    let stale = false
    explainPuzzle(puzzle, pool.evaluate)
      .then((a) => !stale && setAfter(a))
      .catch(() => !stale && setAfter({ why: [], playedLine: [], bestLine: [] }))
    return () => {
      stale = true
    }
  }, [done, puzzle])

  const lines = useMemo<Record<Track, Move[]>>(
    () => ({ played: after?.playedLine.slice(0, 9) ?? [], best: after?.bestLine.slice(0, 9) ?? [] }),
    [after],
  )
  const lastStep = Math.max(lines.played.length, lines.best.length)

  // Winning chances after every move of both lines, for the graph.
  const [chances, setChances] = useState<Record<Track, number[]> | null>(null)
  useEffect(() => {
    if (!lines.played.length) return
    let stale = false
    const along = (line: Move[]) =>
      Promise.all(
        line.map(async (m) => {
          const pos = new Chess(m.after)
          if (pos.isCheckmate()) return m.color === puzzle.userColor ? 100 : 0
          if (pos.isGameOver()) return 50
          const r = await pool.evaluate(m.after, 120_000, true)
          return winPct(m.color === puzzle.userColor ? flipScore(r.score) : r.score)
        }),
      )
    Promise.all([along(lines.played), along(lines.best)])
      .then(([played, best]) => !stale && setChances({ played: [puzzle.wpBest, ...played], best: [puzzle.wpBest, ...best] }))
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [lines, puzzle])

  useEffect(() => {
    if (!done) return
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
      e.preventDefault()
      setPlayStep((n) => Math.max(0, Math.min(lastStep, n + (e.key === 'ArrowRight' ? 1 : -1))))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [done, lastStep])

  const shownFen = compare ? puzzle.fen : fen
  const shownLast = compare ? puzzle.oppMove : lastMove
  const them = puzzle.userColor === 'w' ? 'b' : 'w'

  const moveNo = Math.floor(puzzle.ply / 2) + 1
  const side = puzzle.userColor === 'w' ? 'White' : 'Black'

  // ---- review: your line and the best line on two boards, one slider for both
  if (reviewing && after && lines.played.length > 0 && lines.best.length > 0) {
    const firstLabels = { played: labels(puzzle.fen, lines.played), best: labels(puzzle.fen, lines.best) }
    const board = (track: Track) => {
      const line = lines[track]
      const k = Math.min(playStep, line.length)
      const move = k > 0 ? line[k - 1] : undefined
      const position = move ? move.after : puzzle.fen
      const first = line[0]
      const chance = chances ? chances[track][Math.min(playStep, chances[track].length - 1)] : null
      const name = track === 'played' ? 'Your move' : 'Best move'
      return (
        <figure className={`review-board ${track}`} key={track}>
          <figcaption>
            <b>{name}</b>
            <span className="review-first">
              {firstLabels[track][0]}
              {track === 'played' && (puzzle.severity === 'blunder' ? '??' : '?')}
            </span>
            <span className="review-now">{k > 1 ? `now at ${firstLabels[track][k - 1]}` : k === 1 ? 'just played' : 'not played yet'}</span>
          </figcaption>
          <MaterialRow fen={position} side={them} label={puzzle.opponent} />
          <Board
            fen={position}
            orientation={puzzle.userColor}
            lastMove={move ? uciOf(move) : puzzle.oppMove}
            arrows={move ? NO_ARROWS : [{ from: first.from, to: first.to, color: track === 'played' ? 'red' : 'green' }]}
          />
          <MaterialRow fen={position} side={puzzle.userColor} label="You" />
          <div className="review-chance" title="Your winning chances in this position">
            <div className="meter">
              <div style={{ width: `${chance ?? 50}%` }} />
            </div>
            <span>{chance === null ? '…' : `${pct(chance)} winning chances`}</span>
          </div>
        </figure>
      )
    }
    return (
      <div className="review">
        <header className="review-head">
          <div>
            <p className="eyebrow">{index}</p>
            <h1>What you should have played</h1>
            <p className="context">
              {side} to move · move {moveNo} · vs {puzzle.opponent} · {puzzle.speed} · {when(puzzle.date)}
            </p>
          </div>
          <div className="actions">
            <button className="btn primary" onClick={onNext} autoFocus>
              Next puzzle
            </button>
            <button className="btn" onClick={retry}>
              Retry
            </button>
            <a className="btn" href={puzzle.url} target="_blank" rel="noreferrer">
              Open game ↗
            </a>
          </div>
        </header>

        <div className="review-boards">
          {board('played')}
          {board('best')}
        </div>

        <Playout fen={puzzle.fen} lines={lines} chances={chances} step={playStep} onStep={setPlayStep} />

        <div className="review-notes">
          <div className="why">
            <h2>Why</h2>
            {after.why.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
          <dl className="debrief">
            <dt>Result</dt>
            <dd>{note?.text}</dd>
            <dt>Cost</dt>
            <dd>
              Winning chances {pct(puzzle.wpBest)} → {pct(puzzle.wpPlayed)}
              {puzzle.clock !== undefined && puzzle.clock < 60 ? `, with ${Math.round(puzzle.clock)}s on your clock` : ''}
            </dd>
            <dt>Theme</dt>
            <dd>
              {puzzle.themes.join(' · ')} · {puzzle.phase}
            </dd>
          </dl>
        </div>
      </div>
    )
  }

  return (
    <div className="train">
      <div className="train-board">
        <MaterialRow fen={shownFen} side={them} label={puzzle.opponent} />
        <EvalBar color={puzzle.userColor} best={puzzle.wpBest} played={puzzle.wpPlayed} revealed={done} />
        <Board
          fen={shownFen}
          orientation={puzzle.userColor}
          lastMove={shownLast}
          interactive={status === 'play' && !compare}
          onMove={onMove}
          arrows={arrows}
        />
        <MaterialRow fen={shownFen} side={puzzle.userColor} label="You" />
      </div>

      <aside className="panel">
        <p className="eyebrow">{index}</p>
        <h1>{done ? 'What you should have played' : 'What should you have played?'}</h1>
        <p className="context">
          {side} to move · move {moveNo}
          <br />
          vs {puzzle.opponent} · {puzzle.speed} · {when(puzzle.date)}
        </p>

        <div className={`note ${note?.tone ?? 'info'}`} role="status">
          {note?.text ??
            (puzzle.userMoves > 1 ? `Find the best move. This one is ${puzzle.userMoves} moves deep.` : 'Find the move you missed.')}
        </div>

        {done && (
          <div className="why" aria-live="polite">
            <h2>Why</h2>
            {after === null ? <p className="fine">Working it out…</p> : after.why.map((line, i) => <p key={i}>{line}</p>)}
          </div>
        )}

        {done && (
          <dl className="debrief">
            <dt>Cost</dt>
            <dd>
              Winning chances {pct(puzzle.wpBest)} → {pct(puzzle.wpPlayed)}
              {puzzle.clock !== undefined && puzzle.clock < 60 ? `, with ${Math.round(puzzle.clock)}s on your clock` : ''}
            </dd>
            <dt>Theme</dt>
            <dd>
              {puzzle.themes.join(' · ')} · {puzzle.phase}
            </dd>
          </dl>
        )}

        <div className="actions">
          {done ? (
            <>
              <button className="btn primary" onClick={onNext} autoFocus>
                Next puzzle
              </button>
              <button className={compare ? 'btn on' : 'btn'} onClick={toggleCompare} aria-pressed={compare}>
                My move
              </button>
              <button className="btn" onClick={retry}>
                Retry
              </button>
              <a className="btn" href={puzzle.url} target="_blank" rel="noreferrer">
                Open game ↗
              </a>
            </>
          ) : (
            <>
              <button
                className="btn"
                disabled={status !== 'play'}
                onClick={() => {
                  clean.current = false
                  setHint(true)
                }}
              >
                Hint
              </button>
              <button className="btn" disabled={status !== 'play'} onClick={showSolution}>
                Solution
              </button>
              <button className={compare ? 'btn on' : 'btn'} onClick={toggleCompare} aria-pressed={compare}>
                My move
              </button>
              <button className="btn ghost" onClick={onNext}>
                Skip
              </button>
            </>
          )}
        </div>
        {!done && <p className="fine">Hints, the solution and peeking at your move all count as a miss, so the puzzle returns sooner.</p>}
      </aside>
    </div>
  )
}

// ------------------------------------------------------------------ the view

const THEMES: Theme[] = [
  'Hung piece',
  'Walked into a tactic',
  'Free piece',
  'Missed tactic',
  'Fork',
  'Discovered attack',
  'Missed mate',
  'Allowed mate',
  'Back rank',
  'Promotion',
  'Positional',
]

export function Train() {
  const { puzzles, progress, job } = useStore()
  const [filters, setFilters] = useState(loadFilters)
  const [current, setCurrent] = useState<Puzzle | null>(null)
  const [seen, setSeen] = useState(1)
  const [caughtUp, setCaughtUp] = useState(false)

  const update = (patch: Partial<Filters>) => {
    const next = { ...filters, ...patch }
    setFilters(next)
    localStorage.setItem(FILTER_KEY, JSON.stringify(next))
    setCurrent(null)
    setCaughtUp(false)
  }

  const list = useMemo(() => {
    const now = Date.now()
    return puzzles.filter((p) => matches(p, filters, now))
  }, [puzzles, filters])

  const progressRef = useRef(progress)
  progressRef.current = progress

  // Pick the first puzzle once there is one; later ones only on request.
  useEffect(() => {
    if (current || caughtUp || !list.length) return
    const next = pickNext(list, progressRef.current, filters.mode, null)
    if (next) setCurrent(next)
    else setCaughtUp(true)
  }, [list, current, caughtUp, filters.mode])

  // New puzzles arriving during an import can end an "all caught up".
  useEffect(() => setCaughtUp(false), [list.length])

  const next = useCallback(() => {
    const p = pickNext(list, progressRef.current, filters.mode, current?.id ?? null)
    setCurrent(p)
    setCaughtUp(!p)
    setSeen((n) => n + 1)
  }, [list, filters.mode, current])

  const now = Date.now()
  const due = list.filter((p) => progress[p.id] && progress[p.id].due <= now).length
  const fresh = list.filter((p) => !progress[p.id]).length
  const working = job && (job.phase === 'fetching' || job.phase === 'analyzing')

  return (
    <div className="trainview">
      <div className="filters">
        <div className="seg small" role="radiogroup" aria-label="Order">
          <button role="radio" aria-checked={filters.mode === 'smart'} className={filters.mode === 'smart' ? 'on' : ''} onClick={() => update({ mode: 'smart' })}>
            Spaced repetition
          </button>
          <button role="radio" aria-checked={filters.mode === 'random'} className={filters.mode === 'random' ? 'on' : ''} onClick={() => update({ mode: 'random' })}>
            Random
          </button>
        </div>
        <select aria-label="Theme" value={filters.theme} onChange={(e) => update({ theme: e.target.value as Filters['theme'] })}>
          <option value="all">All themes</option>
          {THEMES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select aria-label="Time control" value={filters.speed} onChange={(e) => update({ speed: e.target.value as Filters['speed'] })}>
          <option value="all">All time controls</option>
          {['bullet', 'blitz', 'rapid', 'classical', 'daily'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select aria-label="Phase" value={filters.phase} onChange={(e) => update({ phase: e.target.value as Filters['phase'] })}>
          <option value="all">Any phase</option>
          <option>opening</option>
          <option>middlegame</option>
          <option>endgame</option>
        </select>
        <select aria-label="Period" value={filters.days} onChange={(e) => update({ days: Number(e.target.value) })}>
          <option value={0}>Any date</option>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
        <label className="check">
          <input type="checkbox" checked={filters.blundersOnly} onChange={(e) => update({ blundersOnly: e.target.checked })} />
          Blunders only
        </label>
        <label className="check">
          <input type="checkbox" checked={filters.noTimeTrouble} onChange={(e) => update({ noTimeTrouble: e.target.checked })} />
          Skip time scrambles
        </label>
        <span className="counts">
          {list.length} puzzles · {due} due · {fresh} new
        </span>
      </div>

      {current ? (
        <PuzzlePlayer key={`${current.id}/${seen}`} puzzle={current} index={`Puzzle ${seen} this session`} onNext={next} />
      ) : (
        <div className="empty card">
          {!puzzles.length ? (
            working ? (
              <>
                <h1>Reading your games…</h1>
                <p>The first puzzles show up here as soon as a mistake is found. Games without server analysis take a few seconds each.</p>
              </>
            ) : (
              <>
                <h1>No puzzles yet</h1>
                <p>{job?.phase === 'error' ? job.error : 'No mistakes were found in the imported games. Import more from your player page.'}</p>
                <a className="btn primary" href="#/">
                  Go to import
                </a>
              </>
            )
          ) : !list.length ? (
            <>
              <h1>Nothing matches these filters</h1>
              <button className="btn primary" onClick={() => update({ ...DEFAULTS, mode: filters.mode })}>
                Clear filters
              </button>
            </>
          ) : (
            <>
              <h1>All caught up</h1>
              <p>Nothing is due and there are no new puzzles here. Import more games, or keep going in random order.</p>
              <button className="btn primary" onClick={() => update({ mode: 'random' })}>
                Practise in random order
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
