import { Chess, type Move } from 'chess.js'
import type { Score } from '../types.ts'

/** Lichess' win-chance curve, 0-100 for the side the score is given for. */
export function winPct(s: Score): number {
  if (s.mate !== undefined) return s.mate > 0 ? 100 : 0
  const cp = Math.max(-2000, Math.min(2000, s.cp ?? 0))
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1)
}

export function flipScore(s: Score): Score {
  return s.mate !== undefined ? { mate: -s.mate } : { cp: -(s.cp ?? 0) }
}

export const uciOf = (m: Pick<Move, 'from' | 'to' | 'promotion'>) => m.from + m.to + (m.promotion ?? '')

export function playUci(chess: Chess, uci: string): Move | null {
  try {
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
  } catch {
    return null
  }
}

export const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 }
export const PIECE_NAME: Record<string, string> = {
  p: 'Pawn',
  n: 'Knight',
  b: 'Bishop',
  r: 'Rook',
  q: 'Queen',
  k: 'King',
}

/** "Sicilian Defense: Najdorf Variation" -> "Sicilian Defense" */
export function openingFamily(name: string): string {
  let s = name.split(':')[0].split(',')[0].trim()
  const words = s.split(/\s+/)
  const stop = words.findIndex((w) => /^(Defense|Defence|Game|Opening|Gambit|Attack|System|Countergambit)$/i.test(w))
  if (stop >= 0) s = words.slice(0, stop + 1).join(' ')
  return s || 'Unknown'
}
