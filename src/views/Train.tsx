import { Chess, type Move } from 'chess.js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Board, type Arrow } from '../components/Board.tsx'
import { MoveText } from '../components/MoveText.tsx'
import { flipScore, PIECE_VALUE, playUci, uciOf, winPct } from '../lib/chessutil.ts'
import { pool } from '../lib/engine.ts'
import { explainPuzzle, explainTry, type Aftermath } from '../lib/explain/index.ts'
import { decodeShared, setOnScreen } from '../lib/share.ts'
import { recordResult, relabel, useStore } from '../lib/store.ts'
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
 * Your winning chances, with your side at the bottom like the board. Blank while solving: it would give the puzzle away.
 */
function EvalBar({ color, value }: { color: 'w' | 'b'; value: number | null }) {
  const mine = color === 'w' ? 'white' : 'black'
  const label = value === null ? 'Evaluation hidden until the puzzle is solved' : `Your winning chances: ${pct(value)}`
  return (
    <div className={`evalbar ${mine} ${value === null ? 'hidden' : ''}`} role="img" aria-label={label} title={label}>
      <div className="evalbar-fill" style={{ height: `${value ?? 50}%` }} />
      {value !== null && <span className={`evalbar-num ${value >= 50 ? 'mine' : 'theirs'}`}>{pct(value)}</span>}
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

/** A board with its eval bar on the left and a material row for each side. Every position on the site is shown this way. */
function BoardFrame({
  fen,
  color,
  opponent,
  value,
  lastMove,
  arrows,
  interactive,
  onMove,
}: {
  fen: string
  color: 'w' | 'b'
  opponent: string
  value: number | null
  lastMove?: string
  arrows: Arrow[]
  interactive?: boolean
  onMove?: (from: string, to: string) => void
}) {
  return (
    <div className="boardwrap">
      <MaterialRow fen={fen} side={color === 'w' ? 'b' : 'w'} label={opponent} />
      <EvalBar color={color} value={value} />
      <Board fen={fen} orientation={color} lastMove={lastMove} interactive={interactive} onMove={onMove} arrows={arrows} />
      <MaterialRow fen={fen} side={color} label="You" />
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
  forks,
  step,
  onStep,
}: {
  fen: string
  lines: Record<Track, Move[]>
  chances: Record<Track, number[]> | null
  /** Per line, the index of the first move that was tried on the board instead of coming from the game or the engine. */
  forks: Record<Track, number | null>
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
  const path = (values: number[], from = 0) => values.slice(from).map((v, k) => `${k ? 'L' : 'M'}${left(k + from)} ${top(v)}`).join(' ')
  /** A line of the graph: solid as far as the original line goes, dashed from the move that was tried. */
  const curve = (track: Track, tone: string) => {
    const values = chances![track]
    const fork = forks[track]
    if (fork === null || fork >= values.length - 1) return <path d={path(values)} className={tone} />
    return (
      <>
        <path d={path(values.slice(0, fork + 1))} className={tone} />
        <path d={path(values, fork)} className={`${tone} tried`} />
      </>
    )
  }
  const tried = (track: Track, i: number) => (forks[track] !== null && i >= forks[track] ? ' tried' : '')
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
          <button key={i} className={(step === i + 1 ? 'on' : step > i + 1 ? 'past' : '') + tried(track, i)} onClick={() => pick(i + 1)}>
            {text[track][i]}
          </button>
        ) : (
          <span key={i} />
        ),
      )}
    </div>
  )

  return (
    <section className="playout" aria-label="Play it out">
      <div className="playout-head">
        <h2>Play it out</h2>
        <span className="legend">
          <i className="bad" /> your move <i className="good" /> best move
          <i className="tried" /> your try
        </span>
        <span className="playout-step">
          {step === 0 ? 'Puzzle position' : `${step} of ${last} moves in`}
          <span className="keys"> · ← → to step</span>
        </span>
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
              {curve('played', 'bad')}
              {curve('best', 'good')}
            </>
          )}
        </svg>
        {chances &&
          (['played', 'best'] as Track[]).flatMap((track) =>
            chances[track].map((v, k) => (
              <i
                key={track + k}
                className={`playout-dot ${track === 'best' ? 'good' : 'bad'}${k === Math.min(step, chances[track].length - 1) ? ' on' : ''}${k > 0 ? tried(track, k - 1) : ''}`}
                style={{ left: `${left(k)}%`, top: `${top(v)}%` }}
              />
            )),
          )}
        {chances &&
          (() => {
            const g = clamp(chances.best, step)
            const r = clamp(chances.played, step)
            // Labels sit above the green dot and below the red one, flipping or stepping aside when there is no room.
            const offLine = (track: Track) => (forks[track] !== null && step > forks[track] ? ' tried' : '')
            const close = step > 0 && Math.abs(g - r) < 22
            const greenPos = close ? 'left' : g > 80 ? 'below' : 'above'
            const redPos = close ? 'right' : r < 20 ? 'above' : 'below'
            return (
              <>
                <span className={`playout-value good ${greenPos}${offLine('best')}`} style={{ left: `${left(step)}%`, top: `${top(g)}%` }}>
                  {pct(g)}
                </span>
                {step > 0 && (
                  <span className={`playout-value bad ${redPos}${offLine('played')}`} style={{ left: `${left(step)}%`, top: `${top(r)}%` }}>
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

/** Search size for judging a move you try. The engine's own move is measured with the same budget, so the two compare fairly. */
const CHECK_NODES = 250_000
/** Gaps in winning chances, in points: under the first a move is as good as the best, under the second it is only slightly worse. */
const AS_GOOD = 5
const SLIGHTLY_WORSE = 10

/** A move tried on a review board, and what came of it. */
interface Try {
  /** The moves played as given: the board's line up to the try, then the try. */
  forced: Move[]
  /** Those moves and the engine's best play after them. Just the forced moves until the engine answers. */
  line: Move[]
  /** Null while the engine is looking. */
  why: string[] | null
  /** Your win chance after the try, updated while the engine looks. */
  live: number | null
}

type Status = 'intro' | 'play' | 'checking' | 'wrong' | 'reveal' | 'done'
interface Note {
  tone: 'good' | 'bad' | 'warn' | 'info'
  text: string
}

function PuzzlePlayer({
  puzzle,
  index,
  onNext,
  nextLabel = 'Next puzzle',
  record = true,
}: {
  puzzle: Puzzle
  index: string
  onNext: () => void
  nextLabel?: string
  /** False for a puzzle opened from a link: it is not yours, so it is not scheduled or skipped. */
  record?: boolean
}) {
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

  // On a small screen the feedback can sit below the fold: bring it into view when it changes.
  const noteEl = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (note) noteEl.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [note])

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
        if (record) recordResult(puzzle, clean.current)
      }
      // Let the last move land, then open the review.
      later(1100, () => setReviewing(true))
    },
    [puzzle, record],
  )

  // What the footer's "copy puzzle link" hands out: this puzzle and the feedback showing right now.
  useEffect(() => {
    setOnScreen({ p: puzzle, said: note?.text })
    return () => setOnScreen(null)
  }, [puzzle, note])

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

  /** Your winning chances after the engine's move at each step, measured like a move you try. */
  const baselines = useRef(new Map<number, Promise<number>>())
  const bestChance = (at: number, fen: string) => {
    let known = baselines.current.get(at)
    if (!known) {
      const c = new Chess(fen)
      playUci(c, puzzle.line[at])
      known = c.isCheckmate()
        ? Promise.resolve(100)
        : c.isGameOver()
          ? Promise.resolve(50)
          : pool
              .evaluate(c.fen(), CHECK_NODES, true)
              .then((r) => winPct(flipScore(r.score)))
              .catch(() => puzzle.wpBest)
      baselines.current.set(at, known)
    }
    return known
  }
  // Have it ready before you move, so a check takes one search instead of two.
  useEffect(() => {
    if (status === 'play') void bestChance(step, chess.current.fen())
  }, [status, step])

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
    const verdict = over ? Promise.resolve(50) : pool.evaluate(position, CHECK_NODES, true).then((r) => winPct(flipScore(r.score)))
    Promise.all([verdict, bestChance(step, move.before)])
      .then(([wp, best]) => {
        if (!alive.current) return
        const gap = best - wp
        if (gap < AS_GOOD) {
          finish({ tone: 'good', text: `${move.san} works too. The engine preferred ${puzzle.lineSan[step]}.` })
          return
        }
        const fromGame = uci === puzzle.played && step === 0
        if (gap < SLIGHTLY_WORSE) {
          // Not a mistake, so not a miss: just not the move this puzzle is about.
          setNote({
            tone: 'warn',
            text: `${move.san} is ${fromGame ? 'what you played, and it is ' : ''}not bad (${pct(wp)}), but there is a better move (${pct(best)}). Try again.`,
          })
        } else {
          clean.current = false
          setNote({
            tone: 'bad',
            text: fromGame
              ? `${move.san} is what you played in the game. Try again.`
              : `${move.san} leaves you at ${pct(wp)}; the best move keeps ${pct(best)}. Try again.`,
          })
        }
        setStatus('wrong')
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
      .then((a) => {
        if (stale) return
        setAfter(a)
        if (record) relabel(puzzle, a.themes)
      })
      .catch(() => !stale && setAfter({ why: [], playedLine: [], bestLine: [], themes: puzzle.themes }))
    return () => {
      stale = true
    }
  }, [done, puzzle, record])

  // Moves tried on a review board after the solve: that board leaves its line there and the engine plays on.
  const [tries, setTries] = useState<Record<Track, Try | null>>({ played: null, best: null })
  /** Bumped per board on every try and reset, so an answer for an earlier try is dropped. */
  const tryToken = useRef<Record<Track, number>>({ played: 0, best: 0 })
  /** On a phone there is room for one board: this is the one on show, picked by its caption. */
  const [focus, setFocus] = useState<Track>('played')
  const playedTry = tries.played?.line
  const bestTry = tries.best?.line
  const lines = useMemo<Record<Track, Move[]>>(
    () => ({ played: playedTry ?? after?.playedLine.slice(0, 9) ?? [], best: bestTry ?? after?.bestLine.slice(0, 9) ?? [] }),
    [after, playedTry, bestTry],
  )
  const lastStep = Math.max(lines.played.length, lines.best.length)
  /** Where each board left its original line, as an index into its moves. */
  const forks = useMemo<Record<Track, number | null>>(() => {
    const fork = (t: Try | null, original: Move[] | undefined) => {
      if (!t) return null
      const at = t.forced.findIndex((m, i) => !original?.[i] || uciOf(original[i]) !== uciOf(m))
      return at < 0 ? t.forced.length - 1 : at
    }
    return { played: fork(tries.played, after?.playedLine), best: fork(tries.best, after?.bestLine) }
  }, [tries.played, tries.best, after])

  const tryMove = (track: Track, from: string, to: string) => {
    const base = lines[track].slice(0, Math.min(playStep, lines[track].length))
    const pos = new Chess(base.length ? base[base.length - 1].after : puzzle.fen)
    let move: Move
    try {
      move = pos.move({ from, to, promotion: 'q' })
    } catch {
      return
    }
    // Playing the move the line already has is just a step forward.
    const next = lines[track][base.length]
    if (next && uciOf(next) === uciOf(move)) return setPlayStep(base.length + 1)
    const forced = [...base, move]
    const token = ++tryToken.current[track]
    const current = () => tryToken.current[track] === token
    const update = (patch: Partial<Try>) => setTries((t) => (current() && t[track] ? { ...t, [track]: { ...t[track], ...patch } } : t))
    setTries((t) => ({ ...t, [track]: { forced, line: forced, why: null, live: null } }))
    setPlayStep(forced.length)
    explainTry(puzzle, forced.map(uciOf), pool.evaluate, (live) => update({ live }))
      .then((r) => update({ line: r.line.slice(0, forced.length + 6), why: r.why }))
      .catch(() => update({ why: [] }))
  }
  const endTry = (track: Track) => {
    tryToken.current[track]++
    setTries((t) => ({ ...t, [track]: null }))
  }

  // Winning chances after every move of both lines, for the graph and the eval bars. Kept per position, so a try only measures what is new.
  const [evals, setEvals] = useState<ReadonlyMap<string, number>>(new Map())
  const asked = useRef(new Set<string>())
  useEffect(() => {
    for (const m of [...lines.played, ...lines.best]) {
      if (asked.current.has(m.after)) continue
      asked.current.add(m.after)
      const known = (v: number) => setEvals((e) => new Map(e).set(m.after, v))
      const pos = new Chess(m.after)
      if (pos.isCheckmate()) known(m.color === puzzle.userColor ? 100 : 0)
      else if (pos.isGameOver()) known(50)
      else
        pool
          .evaluate(m.after, 120_000, true)
          .then((r) => known(winPct(m.color === puzzle.userColor ? flipScore(r.score) : r.score)))
          .catch(() => asked.current.delete(m.after))
    }
  }, [lines, puzzle])
  const measured = useMemo(() => {
    const along = (line: Move[]) => [puzzle.wpBest, ...line.map((m) => evals.get(m.after))]
    const played = along(lines.played)
    const best = along(lines.best)
    const complete = (v: (number | undefined)[]): v is number[] => v.every((x) => x !== undefined)
    return lines.played.length && complete(played) && complete(best) ? { played, best } : null
  }, [lines, evals, puzzle])
  // While a try is being measured, the graph keeps showing the last complete picture.
  const [chances, setChances] = useState<Record<Track, number[]> | null>(null)
  useEffect(() => {
    if (measured) setChances(measured)
  }, [measured])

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

  const moveNo = Math.floor(puzzle.ply / 2) + 1
  const side = puzzle.userColor === 'w' ? 'White' : 'Black'

  const head = (
    <header className="panel-head">
      <p className="eyebrow">{index}</p>
      <h1>{done ? 'What you should have played' : 'What should you have played?'}</h1>
      <p className="context">
        {side} to move · move {moveNo} · vs {puzzle.opponent} · {puzzle.speed}
        <span className="wide-only"> · {when(puzzle.date)}</span>
      </p>
    </header>
  )
  const cost = (
    <>
      Winning chances {pct(puzzle.wpBest)} → {pct(puzzle.wpPlayed)}
      {puzzle.clock !== undefined && puzzle.clock < 60 ? `, with ${Math.round(puzzle.clock)}s on your clock` : ''}
    </>
  )
  const theme = `${(after?.themes ?? puzzle.themes).join(' · ')} · ${puzzle.phase}`
  const doneActions = (
    <>
      <button className="btn primary" onClick={onNext} autoFocus>
        {nextLabel}
      </button>
      <button className="btn" onClick={retry}>
        Retry
      </button>
      {puzzle.url && (
        <a className="btn" href={puzzle.url} target="_blank" rel="noreferrer">
          Game ↗
        </a>
      )}
    </>
  )

  // ---- review: your line and the best line on two boards, one slider for both
  if (reviewing && after && lines.played.length > 0 && lines.best.length > 0) {
    const text = { played: labels(puzzle.fen, lines.played), best: labels(puzzle.fen, lines.best) }
    const board = (track: Track) => {
      const line = lines[track]
      const k = Math.min(playStep, line.length)
      const move = k > 0 ? line[k - 1] : undefined
      const first = line[0]
      const attempt = tries[track]
      const fork = forks[track]
      // The bar follows the engine while it is still looking at the move just tried.
      const live = attempt && k === attempt.forced.length ? attempt.live : null
      const value = live ?? (move ? evals.get(move.after) : puzzle.wpBest) ?? null
      const tone = fork === 0 ? 'yellow' : track === 'played' ? 'red' : 'green'
      return (
        <figure className={`review-board ${track}${attempt ? ' trying' : ''}${focus === track ? ' shown' : ''}`} key={track}>
          <figcaption onClick={() => setFocus(track)}>
            {attempt && fork !== null ? (
              <>
                <b>Your try</b>
                <span className="review-first">{text[track][fork]}</span>
                <span className="review-sub">
                  {fork > 0 && <span>after {text[track][0]}</span>}
                  <button className="linklike" onClick={() => endTry(track)}>
                    {track === 'played' ? 'Back to my move' : 'Back to best move'}
                  </button>
                </span>
              </>
            ) : (
              <>
                <b>{track === 'played' ? 'Your move' : 'Best move'}</b>
                <span className="review-first">
                  {text[track][0]}
                  {track === 'played' && (puzzle.severity === 'blunder' ? '??' : '?')}
                </span>
                {/* Always there, so the caption keeps its height and the boards stay put from step to step. */}
                <span className="review-sub">{k > 1 && text[track][k - 1]}</span>
              </>
            )}
          </figcaption>
          <BoardFrame
            fen={move ? move.after : puzzle.fen}
            color={puzzle.userColor}
            opponent={puzzle.opponent}
            value={value}
            lastMove={move ? uciOf(move) : puzzle.oppMove}
            arrows={move ? NO_ARROWS : [{ from: first.from, to: first.to, color: tone }]}
            interactive
            onMove={(from, to) => tryMove(track, from, to)}
          />
        </figure>
      )
    }
    const attempts = (['played', 'best'] as Track[]).flatMap((track) => {
      const attempt = tries[track]
      const fork = forks[track]
      if (!attempt || fork === null) return []
      return [
        <div className="try" key={track}>
          <h2>
            Your try: {text[track][fork]}
            {fork > 0 && <small> after {text[track][0]}</small>}
          </h2>
          {attempt.why === null ? (
            <p className="fine">Working it out…</p>
          ) : (
            attempt.why.map((line, i) => (
              <p key={i}>
                <MoveText text={line} orientation={puzzle.userColor} />
              </p>
            ))
          )}
        </div>,
      ]
    })
    return (
      <div className="review">
        <div className="review-boards">
          {board('played')}
          {board('best')}
        </div>

        <aside className="panel">
          {head}
          <div className="dock">
            <div className="actions">{doneActions}</div>
          </div>
          <div className="why" aria-live="polite">
            {attempts}
            <h2>Why</h2>
            {after.why.map((line, i) => (
              <p key={i}>
                <MoveText text={line} orientation={puzzle.userColor} />
              </p>
            ))}
            {!attempts.length && <p className="fine">Curious about another move? Play it on either board.</p>}
          </div>
          <dl className="debrief">
            <dt>Result</dt>
            <dd>{note?.text}</dd>
            <dt>Cost</dt>
            <dd>{cost}</dd>
            <dt>Theme</dt>
            <dd>{theme}</dd>
          </dl>
        </aside>

        <Playout fen={puzzle.fen} lines={lines} chances={chances} forks={forks} step={playStep} onStep={setPlayStep} />
      </div>
    )
  }

  return (
    <div className="train">
      <BoardFrame
        fen={shownFen}
        color={puzzle.userColor}
        opponent={puzzle.opponent}
        value={done ? puzzle.wpBest : null}
        lastMove={shownLast}
        interactive={status === 'play' && !compare}
        onMove={onMove}
        arrows={arrows}
      />

      <aside className="panel">
        {head}

        <div className="dock">
          <div className={`note ${note?.tone ?? 'info'}`} role="status" ref={noteEl}>
            {note?.text ??
              (puzzle.userMoves > 1 ? `Find the best move. This one is ${puzzle.userMoves} moves deep.` : 'Find the move you missed.')}
          </div>
          <div className="actions">
            {done ? (
              doneActions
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
                {record && (
                  <button className="btn ghost" onClick={onNext}>
                    Skip
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {done ? (
          <>
            <div className="why" aria-live="polite">
              <h2>Why</h2>
              {after === null ? <p className="fine">Working it out…</p> : after.why.map((line, i) => (
                    <p key={i}>
                      <MoveText text={line} orientation={puzzle.userColor} />
                    </p>
                  ))}
            </div>
            <dl className="debrief">
              <dt>Cost</dt>
              <dd>{cost}</dd>
              <dt>Theme</dt>
              <dd>{theme}</dd>
            </dl>
          </>
        ) : (
          <p className="fine">Hints, the solution and peeking at your move all count as a miss, so the puzzle returns sooner.</p>
        )}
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
  'Pin',
  'Skewer',
  'Discovered attack',
  'Trapped piece',
  'Removing the defender',
  'Missed mate',
  'Allowed mate',
  'Back rank',
  'Promotion',
  'Damage control',
  'Positional',
]

/** A puzzle opened from a link someone copied. It plays like any other, but nothing about it is saved. */
export function SharedPuzzle({ code }: { code: string }) {
  const { profile } = useStore()
  const shared = useMemo(() => decodeShared(code), [code])
  if (!shared) {
    return (
      <div className="empty card">
        <h1>This puzzle link does not work</h1>
        <p>It may have been cut off when it was copied.</p>
        <a className="btn primary" href="#/">
          Go to Hung Queen
        </a>
      </div>
    )
  }
  return (
    <PuzzlePlayer
      key={code}
      puzzle={shared.p}
      index="Shared puzzle"
      record={false}
      nextLabel={profile ? 'Back to training' : 'Try it with your games'}
      onNext={() => {
        location.hash = profile ? '/train' : '/'
      }}
    />
  )
}

export function Train() {
  const { puzzles, progress, job } = useStore()
  const [filters, setFilters] = useState(loadFilters)
  const [current, setCurrent] = useState<Puzzle | null>(null)
  const [seen, setSeen] = useState(1)
  const [caughtUp, setCaughtUp] = useState(false)
  const [open, setOpen] = useState(false)
  const active = (Object.keys(DEFAULTS) as (keyof Filters)[]).filter((k) => filters[k] !== DEFAULTS[k]).length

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
      <div className="toolbar">
        <span className="counts">
          {list.length} puzzles · {due} due · {fresh} new
        </span>
        <button className={active ? 'btn small on' : 'btn small'} aria-expanded={open} onClick={() => setOpen(!open)}>
          Filters{active ? ` · ${active}` : ''}
        </button>
      </div>

      {open && (
        <div className="filters">
          <label className="field">
            Order
            <select value={filters.mode} onChange={(e) => update({ mode: e.target.value as Filters['mode'] })}>
              <option value="smart">Spaced repetition</option>
              <option value="random">Random</option>
            </select>
          </label>
          <label className="field">
            Theme
            <select value={filters.theme} onChange={(e) => update({ theme: e.target.value as Filters['theme'] })}>
              <option value="all">All themes</option>
              {THEMES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Time control
            <select value={filters.speed} onChange={(e) => update({ speed: e.target.value as Filters['speed'] })}>
              <option value="all">All time controls</option>
              {['bullet', 'blitz', 'rapid', 'classical', 'daily'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Phase
            <select value={filters.phase} onChange={(e) => update({ phase: e.target.value as Filters['phase'] })}>
              <option value="all">Any phase</option>
              <option>opening</option>
              <option>middlegame</option>
              <option>endgame</option>
            </select>
          </label>
          <label className="field">
            Played
            <select value={filters.days} onChange={(e) => update({ days: Number(e.target.value) })}>
              <option value={0}>Any date</option>
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
          </label>
          <div className="filters-foot">
            <label className="check">
              <input type="checkbox" checked={filters.blundersOnly} onChange={(e) => update({ blundersOnly: e.target.checked })} />
              Blunders only
            </label>
            <label className="check">
              <input type="checkbox" checked={filters.noTimeTrouble} onChange={(e) => update({ noTimeTrouble: e.target.checked })} />
              Skip time scrambles
            </label>
            {active > 0 && (
              <button className="btn small ghost" onClick={() => update(DEFAULTS)}>
                Clear
              </button>
            )}
          </div>
        </div>
      )}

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
