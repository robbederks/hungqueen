import { Chess, type Move, type Square } from 'chess.js'
import type { Color, Evaluator, Puzzle } from '../types.ts'
import { PIECE_VALUE, playUci, uciOf } from './chessutil.ts'

// Rule-based explanations: no language model, only the engine's lines and some bookkeeping.
// It can say what was lost and how, and what the best move does about it. It cannot explain
// purely positional judgement, and says so instead of making something up.

const NAME: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }
const other = (c: Color): Color => (c === 'w' ? 'b' : 'w')
const sideName = (c: Color) => (c === 'w' ? 'White' : 'Black')

/** A move inside explanation text, with the positions around it: [[san|fen before|fen after|from+to]]. */
const ref = (m: Move) => `[[${m.san}|${m.before}|${m.after}|${m.from}${m.to}]]`
/** A run of moves that belong together, such as "17. Qxb7 Rb8 18. Qa6", sits between [[<]] and [[>]]. */
const TOKEN = /\[\[<\]\]|\[\[>\]\]|\[\[([^|\]]+)\|([^|\]]+)\|([^|\]]+)\|([^\]]+)\]\]/g

export interface MoveRef {
  san: string
  /** The position the move is played in. */
  before: string
  /** The position after the move. */
  fen: string
  uci: string
}

/** Moves that are played one after another, with the text between them (move numbers). A lone move is a line of one. */
export interface MoveLine {
  parts: (string | MoveRef)[]
}

/** Split explanation text into plain text and the lines of moves in it. */
export function parseMoves(text: string): (string | MoveLine)[] {
  const out: (string | MoveLine)[] = []
  let line: MoveLine | null = null
  let at = 0
  const plainText = (s: string) => {
    if (s) (line ? line.parts : out).push(s)
  }
  for (const m of text.matchAll(TOKEN)) {
    plainText(text.slice(at, m.index))
    at = m.index + m[0].length
    if (m[0] === '[[<]]') {
      line = { parts: [] }
      out.push(line)
    } else if (m[0] === '[[>]]') {
      line = null
    } else {
      const move: MoveRef = { san: m[1], before: m[2], fen: m[3], uci: m[4] }
      if (line) line.parts.push(move)
      else out.push({ parts: [move] })
    }
  }
  plainText(text.slice(at))
  return out
}

/** Explanation text without the move markup. */
export const plain = (text: string) => text.replace(TOKEN, (_, san?: string) => san ?? '')

/** "17. Qxb7 Rb8 18. Qa6" starting from whoever is to move in `fen`. */
export function numbered(fen: string, moves: Move[]): string {
  const parts = fen.split(' ')
  let n = Number(parts[5]) || 1
  let white = parts[1] === 'w'
  const out: string[] = []
  moves.forEach((m, i) => {
    if (white) out.push(`${n}. ${ref(m)}`)
    else out.push(i === 0 ? `${n}… ${ref(m)}` : ref(m))
    if (!white) n++
    white = !white
  })
  return `[[<]]${out.join(' ')}[[>]]`
}

function movesFrom(fen: string, ucis: string[]): Move[] {
  const chess = new Chess(fen)
  const out: Move[] = []
  for (const u of ucis) {
    const m = playUci(chess, u)
    if (!m) break
    out.push(m)
  }
  return out
}

interface Unit {
  type: string
  square: Square
  /** Index in the line of the move that captured it. */
  at: number
}

interface Outcome {
  /** Net result for `me` after like-for-like trades are cancelled out. */
  lost: Unit[]
  won: Unit[]
  net: number
  /** Index of the last move that matters for the material count. */
  upTo: number
  theyPromote: boolean
}

/** Count what `me` wins and loses over the first few moves of a line. */
function tally(line: Move[], me: Color, maxPlies = 6): Outcome {
  // Never stop on a capture: the recapture may be the very next move.
  let n = Math.min(maxPlies, line.length)
  while (n < line.length && n < maxPlies + 4 && line[n - 1]?.captured) n++

  const lost: Unit[] = []
  const won: Unit[] = []
  let theyPromote = false
  for (let i = 0; i < n; i++) {
    const m = line[i]
    if (m.captured) (m.color === me ? won : lost).push({ type: m.captured, square: m.to, at: i })
    if (m.promotion && m.color !== me) theyPromote = true
  }
  // Cancel even trades, most valuable first.
  const byValue = (a: Unit, b: Unit) => PIECE_VALUE[b.type] - PIECE_VALUE[a.type]
  lost.sort(byValue)
  won.sort(byValue)
  for (let i = lost.length - 1; i >= 0; i--) {
    const j = won.findIndex((w) => PIECE_VALUE[w.type] === PIECE_VALUE[lost[i].type])
    if (j >= 0) {
      won.splice(j, 1)
      lost.splice(i, 1)
    }
  }
  const sum = (u: Unit[]) => u.reduce((s, x) => s + PIECE_VALUE[x.type], 0)
  const upTo = Math.max(0, ...lost.map((u) => u.at), ...won.map((u) => u.at))
  return { lost, won, net: sum(won) - sum(lost), upTo, theyPromote }
}

function listUnits(units: Unit[]): string {
  const counts = new Map<string, number>()
  for (const u of units) counts.set(u.type, (counts.get(u.type) ?? 0) + 1)
  const words = [...counts].map(([t, n]) => (n === 1 ? (t === 'q' ? 'the queen' : `a ${NAME[t]}`) : `${n === 2 ? 'two' : n} ${NAME[t]}s`))
  return words.length <= 1 ? (words[0] ?? 'material') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
}

/** "a pawn", "the exchange", "a rook for a knight" */
function describe(given: Unit[], taken: Unit[]): string {
  if (!taken.length) return listUnits(given)
  if (given.length === 1 && taken.length === 1 && given[0].type === 'r' && 'nb'.includes(taken[0].type)) return 'the exchange'
  // Anything messier than two-for-two reads better as plain "material" next to the line itself.
  if (given.length > 2 || taken.length > 2) return 'material'
  return `${listUnits(given)} for ${listUnits(taken)}`
}

const attackedPieces = (pos: Chess, from: Square, by: Color) =>
  pos
    .board()
    .flat()
    .filter((p): p is NonNullable<typeof p> => !!p && p.color !== by && p.type !== 'p' && pos.attackers(p.square, by).includes(from))

/** Two or more worthwhile targets hit by the piece that just moved. */
function forkTargets(move: Move): string[] {
  const pos = new Chess(move.after)
  const mover = move.promotion ?? move.piece
  const hit = attackedPieces(pos, move.to, move.color).filter(
    (t) => t.type === 'k' || PIECE_VALUE[t.type] > PIECE_VALUE[mover] || !pos.isAttacked(t.square, other(move.color)),
  )
  return hit.length >= 2 ? hit.map((t) => `${NAME[t.type]} on ${t.square}`) : []
}

function doubledPawnFile(line: Move[], me: Color): string | null {
  for (const m of line.slice(0, 4)) {
    if (m.color !== me || m.piece !== 'p' || !m.captured) continue
    const pos = new Chess(m.after)
    const file = m.to[0]
    const pawns = pos
      .board()
      .flat()
      .filter((p) => p && p.color === me && p.type === 'p' && p.square[0] === file).length
    if (pawns >= 2) return file
  }
  return null
}

export interface ExplainInput {
  fen: string
  color: Color
  played: Move
  /** After the move you played, starting with their reply. */
  refutation: Move[]
  /** They mate in this many moves after your move, if they do. */
  theyMateIn?: number
  best: Move
  /** After the best move, starting with their reply. */
  continuation: Move[]
  /** You mate in this many moves, counting the best move itself. */
  youMateIn?: number
  /** Their refuting move tried against the best move instead, if it is legal there. */
  probe?: Move[]
  wpBest: number
  wpPlayed: number
}

export function explain(x: ExplainInput): string[] {
  const me = x.color
  const them = sideName(other(me))
  const out: string[] = []
  const pct = (n: number) => `${Math.round(n)}%`
  const afterPlayed = new Chess(x.played.after)
  const reply = x.refutation[0]

  // ---- what your move allowed
  const bad = tally(x.refutation, me)
  /** The piece of yours that ends up lost, if it was already standing there after your move. */
  let target: Unit | null = null

  if (x.theyMateIn !== undefined && x.refutation.length) {
    const shown = x.refutation.slice(0, Math.min(x.refutation.length, x.theyMateIn * 2 - 1, 7))
    out.push(
      `${ref(x.played)} allows ${x.theyMateIn === 1 ? 'checkmate' : `mate in ${x.theyMateIn}`}: ${numbered(x.fen, [x.played, ...shown])}.`,
    )
  } else if (bad.net <= -1 && reply) {
    const what = describe(bad.lost, bad.won)
    const shown = x.refutation.slice(0, bad.upTo + 1)
    let how = ''
    const top = bad.lost[0]
    const stoodThere = afterPlayed.get(top.square)
    const untouched = !x.refutation.slice(0, top.at).some((m) => m.color === me && m.to === top.square)
    if (stoodThere && stoodThere.color === me && stoodThere.type === top.type && untouched) target = top

    const fork = forkTargets(reply)
    if (target && reply.to === target.square && reply.captured) {
      how =
        target.square === x.played.to
          ? ` The ${NAME[target.type]} can simply be taken on ${target.square}.`
          : ` It leaves your ${NAME[target.type]} on ${target.square} without enough protection.`
    } else if (target && reply.captured && afterPlayed.attackers(target.square, me).includes(reply.to)) {
      how = ` ${ref(reply)} removes the ${NAME[reply.captured]} that was defending ${target.square}.`
    } else if (fork.length) {
      how = ` ${ref(reply)} attacks your ${fork.slice(0, 2).join(' and your ')} at once.`
    } else if (reply.san.includes('+')) {
      how = ` ${ref(reply)} comes with check, so you have no time to save everything.`
    }
    out.push(`${ref(x.played)} loses ${what}: ${numbered(x.fen, [x.played, ...shown])}.${how}`)
  } else if (bad.theyPromote) {
    out.push(`${ref(x.played)} lets ${them} promote a pawn: ${numbered(x.fen, [x.played, ...x.refutation.slice(0, 6)])}.`)
  }

  const file = doubledPawnFile(x.refutation, me)
  if (file && out.length) out.push(`It also leaves you with doubled pawns on the ${file}-file.`)

  // ---- what the best move does
  const bestLine = [x.best, ...x.continuation]
  const good = tally(bestLine, me)
  const bestShown = (n: number) => numbered(x.fen, bestLine.slice(0, n))
  const before = new Chess(x.fen)

  if (x.youMateIn !== undefined) {
    out.push(
      x.youMateIn === 1
        ? `${ref(x.best)} is checkmate.`
        : `${ref(x.best)} forces mate in ${x.youMateIn}: ${bestShown(Math.min(bestLine.length, x.youMateIn * 2 - 1))}.`,
    )
  } else if (good.net >= 1) {
    const what = describe(good.won, good.lost)
    const fork = forkTargets(x.best)
    const victim = x.best.captured ? before.get(x.best.to) : undefined
    let how = ''
    if (victim && x.best.to === good.won[0]?.square && !before.isAttacked(x.best.to, other(me))) {
      how = ` The ${NAME[victim.type]} on ${x.best.to} was not defended.`
    } else if (fork.length) {
      how = ` It attacks the ${fork.slice(0, 2).join(' and the ')} at once.`
    }
    out.push(`${ref(x.best)} wins ${what}: ${bestShown(good.upTo + 1)}.${how}`)
  } else if (target) {
    const piece = `${NAME[target.type]} on ${target.square}`
    const defendersBefore = before.attackers(target.square, me).length
    const defendersAfter = new Chess(x.best.after).attackers(target.square, me).length
    const probeResult = x.probe && x.probe.length > 1 ? tally(x.probe, me) : null
    if (x.best.from === target.square) {
      out.push(`${ref(x.best)} moves the ${NAME[target.type]} out of danger.`)
    } else if (reply && x.best.to === reply.from) {
      out.push(`${ref(x.best)} takes the ${NAME[reply.piece]} that was about to cause the trouble.`)
    } else if (before.get(target.square) && defendersAfter > defendersBefore) {
      out.push(
        `${ref(x.best)} gives your ${piece} another defender` +
          (probeResult && probeResult.net >= 0
            ? `, so ${ref(x.probe![0])} no longer wins anything: ${numbered(x.best.after, x.probe!.slice(0, 4))}.`
            : '.'),
      )
    } else if (probeResult && probeResult.net >= 0) {
      out.push(`After ${ref(x.best)} the same idea no longer works: ${numbered(x.best.after, x.probe!.slice(0, 4))}.`)
    } else {
      out.push(`${ref(x.best)} keeps everything protected: ${bestShown(Math.min(bestLine.length, 5))}.`)
    }
  }

  // ---- nothing concrete to point at
  if (!out.length) {
    out.push(
      `No tactic decides this one, it is a positional call. After ${numbered(x.fen, [x.played, ...x.refutation.slice(0, 3)])} the engine gives you ${pct(x.wpPlayed)}; after ${bestShown(Math.min(bestLine.length, 4))} it gives you ${pct(x.wpBest)}.`,
    )
  } else if (x.youMateIn === undefined && good.net < 1 && !target) {
    out.push(`The engine's choice was ${bestShown(Math.min(bestLine.length, 5))}, which keeps you at ${pct(x.wpBest)}.`)
  }
  return out
}

const NODES = 300_000

export interface Aftermath {
  /** Sentences explaining the difference. */
  why: string[]
  /** The move you played and the engine's best play for both sides after it. */
  playedLine: Move[]
  /** The best move and the engine's best play for both sides after it. */
  bestLine: Move[]
}

/** Gather the engine lines after both moves (about a second of search) and explain the difference. */
export async function explainPuzzle(p: Puzzle, evaluate: Evaluator): Promise<Aftermath> {
  const a = new Chess(p.fen)
  const played = playUci(a, p.played)
  const b = new Chess(p.fen)
  const best = playUci(b, p.line[0])
  if (!played || !best) return { why: [], playedLine: [], bestLine: [] }

  const search = (pos: Chess) => (pos.isGameOver() ? null : evaluate(pos.fen(), NODES, true))
  const [ref, cont] = await Promise.all([search(a), search(b)])
  const refutation = ref ? movesFrom(a.fen(), ref.pv) : []
  const continuation = cont ? movesFrom(b.fen(), cont.pv) : []

  // Would their refutation also work against the best move?
  let probe: Move[] | undefined
  const reply = refutation[0]
  if (reply && continuation[0] && uciOf(reply) === uciOf(continuation[0])) probe = continuation
  else if (reply) {
    const c = new Chess(b.fen())
    const same = playUci(c, uciOf(reply))
    if (same) {
      const r = await search(c)
      probe = [same, ...(r ? movesFrom(c.fen(), r.pv) : [])]
    }
  }

  const theirMate = a.isCheckmate() ? undefined : ref?.score.mate
  const myMate = b.isCheckmate() ? 1 : cont?.score.mate !== undefined && cont.score.mate < 0 ? -cont.score.mate + 1 : undefined
  const why = explain({
    fen: p.fen,
    color: p.userColor,
    played,
    refutation,
    theyMateIn: theirMate !== undefined && theirMate > 0 ? theirMate : undefined,
    best,
    continuation,
    youMateIn: myMate,
    probe,
    wpBest: p.wpBest,
    wpPlayed: p.wpPlayed,
  })
  return { why, playedLine: [played, ...refutation], bestLine: [best, ...continuation] }
}
