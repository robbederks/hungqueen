import { Chess, type Move, type Square } from 'chess.js'
import type { Color, Phase, Score, Theme } from '../types.ts'
import { PIECE_VALUE } from './chessutil.ts'

const other = (c: Color): Color => (c === 'w' ? 'b' : 'w')

function pieces(chess: Chess, color: Color) {
  return chess
    .board()
    .flat()
    .filter((p): p is NonNullable<typeof p> => !!p && p.color === color)
}

export function phaseOf(fen: string, ply: number): Phase {
  const placement = fen.split(' ')[0]
  const minorsAndMajors = (placement.match(/[nbrqNBRQ]/g) ?? []).length
  if (minorsAndMajors <= 6) return 'endgame'
  return ply < 20 ? 'opening' : 'middlegame'
}

/** A capture that wins material outright: the target is worth more than the taker, or nothing defends it. */
function winsMaterial(chess: Chess, m: Move): boolean {
  if (!m.captured) return false
  const gain = PIECE_VALUE[m.captured]
  if (gain < 3) return false
  if (gain > PIECE_VALUE[m.piece]) return true
  return !chess.isAttacked(m.to, other(m.color))
}

/** Material won by whoever moves first over the opening plies of a line, stopping on the other side's move. */
function materialSwing(line: Move[]): number {
  const n = Math.min(6, line.length - (line.length % 2 === 1 && line.length > 1 ? 1 : 0))
  let swing = 0
  for (let i = 0; i < n; i++) {
    const m = line[i]
    const gain = (m.captured ? PIECE_VALUE[m.captured] : 0) + (m.promotion ? PIECE_VALUE[m.promotion] - 1 : 0)
    swing += i % 2 === 0 ? gain : -gain
  }
  return swing
}

export interface ThemeInput {
  fen: string
  /** Your colour. */
  color: Color
  played: Move
  /** Best line, starting with your move. */
  line: Move[]
  /** Their best answer to the move you played, starting with their move. */
  refutation: Move[]
  /** From your point of view. */
  best: Score
  after: Score
}

export function detectThemes(x: ThemeInput): Theme[] {
  const themes: Theme[] = []
  const me = x.color
  const them = other(me)
  const first = x.line[0]
  const last = x.line[x.line.length - 1]

  const mating = (x.best.mate !== undefined && x.best.mate > 0) || x.line.some((m, i) => i % 2 === 0 && m.san.endsWith('#'))
  if (mating) {
    themes.push('Missed mate')
    if (last?.san.endsWith('#') && (last.piece === 'r' || last.piece === 'q')) {
      const rank = last.to[1]
      const end = new Chess(last.after)
      const king = pieces(end, them).find((p) => p.type === 'k')
      if (king && (rank === '1' || rank === '8') && king.square[1] === rank) themes.push('Back rank')
    }
  }
  if (x.after.mate !== undefined && x.after.mate < 0 && !(x.best.mate !== undefined && x.best.mate < 0)) {
    themes.push('Allowed mate')
  }

  // After the move you played: can they simply take something?
  const afterPlayed = new Chess(x.played.after)
  const hung = afterPlayed
    .moves({ verbose: true })
    .some((m) => winsMaterial(afterPlayed, m) && !(x.played.captured && PIECE_VALUE[x.played.captured] >= PIECE_VALUE[m.captured!]))
  const reply = x.refutation[0]
  if (!themes.includes('Allowed mate')) {
    if (hung || (reply?.captured && PIECE_VALUE[reply.captured] >= 3 && materialSwing(x.refutation) >= 2)) themes.push('Hung piece')
    else if (materialSwing(x.refutation) >= 2) themes.push('Walked into a tactic')
  }

  if (first) {
    const before = new Chess(x.fen)
    if (winsMaterial(before, first)) themes.push('Free piece')

    const pos = new Chess(first.after)
    const targets = pieces(pos, them).filter((p) => p.type !== 'p')
    const worthIt = (sq: Square, type: string, attackerType: string) =>
      type === 'k' || PIECE_VALUE[type] > PIECE_VALUE[attackerType] || !pos.isAttacked(sq, them)

    const forked = targets.filter(
      (t) => pos.attackers(t.square, me).includes(first.to) && worthIt(t.square, t.type, first.promotion ?? first.piece),
    )
    if (forked.length >= 2) themes.push('Fork')

    const discovered = targets.some((t) => {
      const was = new Set(before.attackers(t.square, me))
      return pos.attackers(t.square, me).some((sq) => {
        if (sq === first.to || was.has(sq)) return false
        const a = pos.get(sq)
        return !!a && 'brq'.includes(a.type) && worthIt(t.square, t.type, a.type)
      })
    })
    if (discovered) themes.push('Discovered attack')
  }

  if (x.line.some((m, i) => i % 2 === 0 && m.promotion)) themes.push('Promotion')
  const tactical: Theme[] = ['Missed mate', 'Free piece', 'Fork', 'Discovered attack', 'Promotion']
  if (!themes.some((t) => tactical.includes(t)) && materialSwing(x.line) >= 2) themes.push('Missed tactic')
  if (!themes.length) themes.push('Positional')
  return themes
}
