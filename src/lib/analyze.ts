import { Chess, type Move } from 'chess.js'
import type { Evaluator, Game, GameStats, PieceLetter, Puzzle, Score } from '../types.ts'
import { flipScore, playUci, uciOf, winPct } from './chessutil.ts'
import { story } from './explain/facts.ts'
import { detectThemes, phaseOf } from './themes.ts'

/** Plies skipped at the start of every game: nobody needs a puzzle about move two. */
const START_PLY = 6
const SCAN_NODES = 80_000
const VERIFY_NODES = 500_000

// Win-chance drops, in percentage points. Same scale Lichess uses for ?!, ? and ??.
const INACCURACY = 5
const MISTAKE = 10
const BLUNDER = 15

export interface AnalyzeResult {
  stats: GameStats
  puzzles: Puzzle[]
  by: 'lichess' | 'local'
}

const emptyStats = (): GameStats => ({
  userMoves: 0,
  inaccuracies: 0,
  mistakes: 0,
  blunders: 0,
  pieceMoves: {},
  pieceErrors: {},
})

/** Score of a finished position from the side to move, or null if the game goes on. */
function terminalScore(fen: string): Score | null {
  const c = new Chess(fen)
  if (c.isCheckmate()) return { mate: -1 }
  if (c.isGameOver()) return { cp: 0 }
  return null
}

function lineMoves(fen: string, ucis: string[]): Move[] {
  const chess = new Chess(fen)
  const out: Move[] = []
  for (const u of ucis) {
    const m = playUci(chess, u)
    if (!m) break
    out.push(m)
  }
  return out
}

function sanLineToUci(fen: string, sans: string[]): string[] {
  const chess = new Chess(fen)
  const out: string[] = []
  for (const san of sans) {
    try {
      out.push(uciOf(chess.move(san)))
    } catch {
      break
    }
  }
  return out
}

/** How many of your own moves the puzzle asks for: the whole mate, or a forcing follow-up. */
function userMoveCount(line: Move[], best: Score): number {
  const available = Math.ceil(line.length / 2)
  if (best.mate !== undefined && best.mate > 0) return Math.max(1, Math.min(best.mate, 4, available))
  let n = 1
  while (n < 3 && line.length >= 2 * n + 1) {
    const next = line[2 * n]
    if (!next.captured && !/[+#]/.test(next.san)) break
    n++
  }
  return n
}

export async function analyzeGame(game: Game, evaluate: Evaluator, signal?: AbortSignal): Promise<AnalyzeResult> {
  const chess = new Chess()
  const fens = [chess.fen()]
  const moves: Move[] = []
  for (const san of game.moves) {
    try {
      moves.push(chess.move(san))
    } catch {
      break
    }
    fens.push(chess.fen())
  }
  const n = moves.length
  const userIsWhite = game.userColor === 'w'
  const isUserPly = (i: number) => (i % 2 === 0) === userIsWhite
  /** Convert a side-to-move score at ply i to your point of view. */
  const mine = (i: number, s: Score) => (isUserPly(i) ? s : flipScore(s))

  const la = game.lichessAnalysis
  const useLichess = !!la && la.length >= n - 1
  /** Scores from your point of view, indexed by ply (position before move i). */
  const scores: (Score | undefined)[] = new Array(n + 1)
  const scanPv: (string[] | undefined)[] = new Array(n + 1)

  if (useLichess) {
    const fromWhite = (s: Score) => (userIsWhite ? s : flipScore(s))
    scores[0] = fromWhite({ cp: 15 })
    for (let i = 1; i <= n; i++) {
      const e = la[i - 1]
      if (e && (e.eval !== undefined || e.mate !== undefined)) {
        scores[i] = fromWhite(e.mate !== undefined ? { mate: e.mate } : { cp: e.eval })
      } else {
        const t = terminalScore(fens[i])
        if (t) scores[i] = mine(i, t)
      }
    }
  } else {
    await Promise.all(
      fens.map(async (fen, i) => {
        if (i < START_PLY) return
        const t = i === n ? terminalScore(fen) : null
        if (t) {
          scores[i] = mine(i, t)
          return
        }
        const r = await evaluate(fen, SCAN_NODES)
        scores[i] = mine(i, r.score)
        scanPv[i] = r.pv
      }),
    )
  }
  signal?.throwIfAborted()

  const stats = emptyStats()
  const puzzles: Puzzle[] = []

  for (let i = START_PLY; i < n; i++) {
    if (!isUserPly(i)) continue
    const m = moves[i]
    let before = scores[i]
    let after = scores[i + 1]
    if (!before || !after) continue
    let loss = winPct(before) - winPct(after)

    stats.userMoves++
    stats.pieceMoves[m.piece] = (stats.pieceMoves[m.piece] ?? 0) + 1
    if (loss >= BLUNDER) stats.blunders++
    else if (loss >= MISTAKE) stats.mistakes++
    else if (loss >= INACCURACY) stats.inaccuracies++
    if (loss >= MISTAKE) stats.pieceErrors[m.piece] = (stats.pieceErrors[m.piece] ?? 0) + 1
    if (loss < MISTAKE) continue

    const played = uciOf(m)
    let lineUci: string[]
    let refutationUci: string[] | undefined
    if (useLichess) {
      const e = la[i]
      if (!e?.best || !e.variation) continue
      lineUci = sanLineToUci(fens[i], e.variation.split(' '))
      if (!lineUci.length) lineUci = [e.best]
    } else {
      if (scanPv[i]?.[0] === played) continue
      // Look again, harder, before turning it into a puzzle.
      const [deepBefore, deepAfter] = await Promise.all([
        evaluate(fens[i], VERIFY_NODES),
        terminalScore(fens[i + 1]) ? null : evaluate(fens[i + 1], VERIFY_NODES),
      ])
      signal?.throwIfAborted()
      before = deepBefore.score
      if (deepAfter) after = flipScore(deepAfter.score)
      refutationUci = deepAfter?.pv ?? []
      loss = winPct(before) - winPct(after)
      lineUci = deepBefore.pv
    }
    if (loss < MISTAKE || lineUci[0] === played || !lineUci.length) continue
    // Already lost, or still winning easily: not much to learn either way.
    if (winPct(before) < 20 || winPct(after) > 85) continue

    const line = lineMoves(fens[i], lineUci)
    if (!line.length) continue
    if (!refutationUci) {
      refutationUci = terminalScore(fens[i + 1]) ? [] : (await evaluate(fens[i + 1], SCAN_NODES * 2)).pv
      signal?.throwIfAborted()
    }
    const refutation = lineMoves(fens[i + 1], refutationUci)
    const userMoves = userMoveCount(line, before)
    const kept = line.slice(0, userMoves * 2 - 1)

    puzzles.push({
      id: `${game.id}#${i}`,
      profile: game.profile,
      gameId: game.id,
      ply: i,
      fen: fens[i],
      preFen: i > 0 ? fens[i - 1] : undefined,
      oppMove: i > 0 ? uciOf(moves[i - 1]) : undefined,
      played,
      playedSan: m.san,
      line: kept.map(uciOf),
      lineSan: kept.map((x) => x.san),
      refutationSan: refutation.slice(0, 5).map((x) => x.san),
      userMoves,
      wpBest: winPct(before),
      wpPlayed: winPct(after),
      severity: loss >= BLUNDER ? 'blunder' : 'mistake',
      themes: detectThemes(
        story({
          fen: fens[i],
          me: game.userColor,
          prev: moves[i - 1],
          playedLine: [m, ...refutation],
          bestLine: line,
          theyMateIn: after.mate !== undefined && after.mate < 0 ? -after.mate : undefined,
          youMateIn: before.mate !== undefined && before.mate > 0 ? before.mate : undefined,
          wpBest: winPct(before),
          wpPlayed: winPct(after),
        }),
      ),
      piece: m.piece as PieceLetter,
      phase: phaseOf(fens[i], i),
      clock: game.clocks?.[i - 2] ?? game.clocks?.[i],
      speed: game.speed,
      date: game.date,
      opening: game.opening,
      opponent: userIsWhite ? game.black : game.white,
      userColor: game.userColor,
      url: game.site === 'lichess' ? `${game.url}#${i}` : game.url,
    })
  }

  return { stats, puzzles, by: useLichess ? 'lichess' : 'local' }
}
