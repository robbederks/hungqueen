import { Chess, type Move, type Square } from 'chess.js'
import type { Color } from '../../types.ts'
import { escapes, NAME, piecesOf, value, type Cover } from './board.ts'

// Bookkeeping over a line of moves: who ends up with what.

export interface Unit {
  type: string
  square: Square
  /** Index in the line of the move that captures it. */
  at: number
  /** Set when the piece is counted because it has no way out: the squares it could go to and who guards them. */
  trapped?: Cover[]
}

export interface Outcome {
  /** What `me` gives and gets, after like-for-like trades are cancelled out. */
  lost: Unit[]
  won: Unit[]
  /** Everything captured along the way, trades included, in the order it happened. */
  captures: Unit[]
  /** In pawns, promotions included. */
  net: number
  /** Index of the last move that matters for the material count, trapped pieces aside. */
  upTo: number
  iPromote: boolean
  theyPromote: boolean
  /** Pieces that went in and have no way out, but that the line does not get round to capturing. Not counted above. */
  loose: Loose[]
}

export interface Loose extends Unit {
  mine: boolean
}

/** Count the stuck pieces as gone after all. */
export function claimLoose(out: Outcome): Outcome {
  const lost = [...out.lost, ...out.loose.filter((u) => u.mine)]
  const won = [...out.won, ...out.loose.filter((u) => !u.mine)]
  const sum = (u: Loose[]) => u.reduce((n, x) => n + value(x.type), 0)
  const net = out.net + sum(out.loose.filter((u) => !u.mine)) - sum(out.loose.filter((u) => u.mine))
  return { ...out, lost: lost.sort(byValue), won: won.sort(byValue), net, loose: [] }
}

const byValue = (a: Unit, b: Unit) => value(b.type) - value(a.type)

/** How many plies a piece must stay without a safe square to count as trapped. */
const STUCK_FOR = 9

/** How many moves of the line to count: the first few, and never stopping in the middle of an exchange. */
function horizon(line: Move[], maxPlies: number): number {
  let n = Math.min(maxPlies, line.length)
  while (n < line.length && n < maxPlies + 4 && line[n - 1].captured) n++
  return n
}

/**
 * Count what `me` wins and loses over the first few moves of a line. `owed` is a piece of mine they
 * took on the move before: taking back then counts as getting even, not as winning something.
 */
export function tally(line: Move[], me: Color, owed?: Unit): Outcome {
  const maxPlies = 6
  const n = horizon(line, maxPlies)
  const lost: Unit[] = []
  const won: Unit[] = []
  let promotions = 0
  let iPromote = false
  let theyPromote = false
  for (let i = 0; i < n; i++) {
    const m = line[i]
    if (m.captured) (m.color === me ? won : lost).push({ type: m.captured, square: m.to, at: i })
    if (m.promotion) {
      promotions += (m.color === me ? 1 : -1) * (value(m.promotion) - 1)
      if (m.color === me) iPromote = true
      else theyPromote = true
    }
  }

  // A piece that went in and cannot get out is as good as gone, even if collecting it takes a while.
  const loose: Loose[] = []
  if (n > 0 && n < line.length) {
    const end = new Chess(line[n - 1].after)
    for (const p of [...piecesOf(end, 'w'), ...piecesOf(end, 'b')]) {
      if (p.type === 'p' || p.type === 'k') continue
      const arrived = line.slice(0, n).findLastIndex((m) => m.to === p.square)
      if (arrived < 0 || line[arrived].color !== p.color) continue
      // Stuck means no safe square at any point over the next few moves. Further out, the engine's line says little.
      const next = line.findIndex((m, i) => i > arrived && (m.from === p.square || m.to === p.square))
      const taken = next >= 0 && line[next].to === p.square && line[next].captured ? next : -1
      if (next >= 0 && taken < 0 && next < arrived + STUCK_FOR) continue
      const ways = line
        .slice(arrived, taken < 0 ? arrived + STUCK_FOR : Math.min(taken, arrived + STUCK_FOR))
        .map((m) => escapes(m.after, p.square))
        .filter((w) => w !== null)
      if (ways.length < 2 || ways.some((w) => w.safe.length)) continue
      const unit: Unit = { type: p.type, square: p.square, at: taken < 0 ? arrived : taken, trapped: ways[0].covered }
      if (taken < 0) {
        loose.push({ ...unit, mine: p.color === me })
        continue
      }
      ;(p.color === me ? lost : won).push(unit)
      const back = line[taken + 1]
      if (back?.captured && back.to === p.square) (back.color === me ? won : lost).push({ type: back.captured, square: back.to, at: taken + 1 })
    }
  }

  const captures = [...lost, ...won].sort((a, b) => a.at - b.at)
  if (owed) lost.push(owed)

  // Cancel even trades, most valuable first.
  lost.sort(byValue)
  won.sort(byValue)
  for (let i = lost.length - 1; i >= 0; i--) {
    // Later trades cancel first, so what is left is what started it.
    const j = won.findLastIndex((w) => value(w.type) === value(lost[i].type) && !w.trapped && !lost[i].trapped)
    if (j >= 0) {
      won.splice(j, 1)
      lost.splice(i, 1)
    }
  }
  const sum = (u: Unit[]) => u.reduce((s, x) => s + value(x.type), 0)
  // Even trades that come after the last real gain or loss are not part of the story.
  const upTo = Math.max(0, ...[...lost, ...won].filter((u) => !u.trapped).map((u) => u.at))
  return { lost, won, captures, net: sum(won) - sum(lost) + promotions, upTo, iPromote, theyPromote, loose }
}

/** The moves to show for a material count: up to the last capture, and two more when it looks as if it could be taken back. */
export function shown(line: Move[], out: Outcome, atLeast = 0): Move[] {
  if (atLeast > out.upTo) return line.slice(0, atLeast + 1)
  const last = line[out.upTo]
  const next = line[out.upTo + 1]
  const open = !!last?.captured && !!next && new Chess(last.after).isAttacked(last.to, next.color) && next.to !== last.to
  return line.slice(0, out.upTo + (open ? 3 : 1))
}

export function listUnits(units: Unit[]): string {
  const counts = new Map<string, number>()
  for (const u of units) counts.set(u.type, (counts.get(u.type) ?? 0) + 1)
  const words = [...counts].map(([t, n]) => (n === 1 ? (t === 'q' ? 'the queen' : `a ${NAME[t]}`) : `${n === 2 ? 'two' : n} ${NAME[t]}s`))
  return words.length <= 1 ? (words[0] ?? 'material') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
}

/** "a pawn", "the exchange", "a rook for a knight" */
export function describe(given: Unit[], taken: Unit[]): string {
  if (!given.length) return 'material'
  if (!taken.length) return listUnits(given)
  if (given.length === 1 && taken.length === 1 && given[0].type === 'r' && 'nb'.includes(taken[0].type)) return 'the exchange'
  // Anything messier than two-for-two reads better as plain "material" next to the line itself.
  if (given.length > 2 || taken.length > 2) return 'material'
  return `${listUnits(given)} for ${listUnits(taken)}`
}

/** "a pawn down", "a piece down" */
export function deficit(pawns: number): string {
  if (pawns === 1) return 'a pawn down'
  if (pawns === 2) return 'two pawns down'
  if (pawns === 3) return 'a piece down'
  return 'behind in material'
}
