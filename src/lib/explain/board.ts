import { Chess, type Move, type Square } from 'chess.js'
import type { Color } from '../../types.ts'
import { PIECE_VALUE } from '../chessutil.ts'

// Questions about a single position that the rules of chess can answer: who attacks what,
// which squares are safe, what is pinned. No engine here.

export const NAME: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }
export const other = (c: Color): Color => (c === 'w' ? 'b' : 'w')
export const sideName = (c: Color) => (c === 'w' ? 'White' : 'Black')
export const value = (type: string) => PIECE_VALUE[type]

export interface Piece {
  type: string
  color: Color
  square: Square
}

export function pieceAt(pos: Chess, square: Square): Piece | null {
  const p = pos.get(square)
  return p ? { type: p.type, color: p.color, square } : null
}

export const piecesOf = (pos: Chess, color: Color): Piece[] =>
  pos
    .board()
    .flat()
    .filter((p): p is NonNullable<typeof p> => !!p && p.color === color)

const xy = (s: Square) => [s.charCodeAt(0) - 97, Number(s[1]) - 1] as const
const squareAt = (x: number, y: number): Square | null => (x < 0 || x > 7 || y < 0 || y > 7 ? null : (('abcdefgh'[x] + (y + 1)) as Square))

/** The squares strictly between two squares on one rank, file or diagonal; null when they are not on one. */
export function between(a: Square, b: Square): Square[] | null {
  const [ax, ay] = xy(a)
  const [bx, by] = xy(b)
  const dx = Math.sign(bx - ax)
  const dy = Math.sign(by - ay)
  if (a === b || !((ax === bx || ay === by) || Math.abs(bx - ax) === Math.abs(by - ay))) return null
  const out: Square[] = []
  for (let x = ax + dx, y = ay + dy; x !== bx || y !== by; x += dx, y += dy) out.push(squareAt(x, y)!)
  return out
}

function firstPiece(pos: Chess, from: Square, dx: number, dy: number): Piece | null {
  let [x, y] = xy(from)
  for (;;) {
    const s = squareAt((x += dx), (y += dy))
    if (!s) return null
    const p = pieceAt(pos, s)
    if (p) return p
  }
}

const slidesAlong = (type: string, dx: number, dy: number) => type === 'q' || (type === 'r' && (dx === 0 || dy === 0)) || (type === 'b' && dx !== 0 && dy !== 0)

const DIRECTIONS = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].filter((dy) => dx || dy).map((dy) => [dx, dy] as const))

export interface Pin {
  pinner: Piece
  /** What stands behind the pinned piece: the king, or something worth more than the pinned piece. */
  behind: Piece
}

/** Is the piece on this square pinned by an enemy bishop, rook or queen? */
export function pinOn(pos: Chess, square: Square): Pin | null {
  const piece = pieceAt(pos, square)
  if (!piece || piece.type === 'k') return null
  for (const [dx, dy] of DIRECTIONS) {
    const pinner = firstPiece(pos, square, dx, dy)
    if (!pinner || pinner.color === piece.color || !slidesAlong(pinner.type, dx, dy)) continue
    const behind = firstPiece(pos, square, -dx, -dy)
    if (behind && behind.color === piece.color && (behind.type === 'k' || value(behind.type) > value(piece.type))) return { pinner, behind }
  }
  return null
}

/** Everything of one colour that bears on a square, counting pieces lined up behind each other. */
export function pressure(pos: Chess, square: Square, by: Color): Square[] {
  const board = new Chess(pos.fen())
  const seen: Square[] = []
  for (;;) {
    const fresh = board.attackers(square, by).filter((s) => !seen.includes(s))
    if (!fresh.length) return seen
    for (const s of fresh) {
      seen.push(s)
      if (board.get(s)?.type !== 'k') board.remove(s)
    }
  }
}

const kingOf = (pos: Chess, color: Color) => piecesOf(pos, color).find((p) => p.type === 'k')

/** The same position with the other side to move, or null when that is not a legal position. */
export function withTurn(fen: string, color: Color): Chess | null {
  const parts = fen.split(' ')
  if (parts[1] === color) return new Chess(fen)
  if (parts[1] === 'b') parts[5] = String(Number(parts[5]) + 1)
  parts[1] = color
  parts[3] = '-'
  try {
    const pos = new Chess(parts.join(' '))
    const waiting = kingOf(pos, other(color))
    return waiting && !pos.isAttacked(waiting.square, color) ? pos : null
  } catch {
    return null
  }
}

/** The position after the side to move passes, for asking what the other side is threatening. */
export const afterPass = (fen: string) => withTurn(fen, other(fen.split(' ')[1] as Color))

export interface Cover {
  square: Square
  /** The cheapest enemy piece that guards the square. */
  by: Piece
}

export interface Escape {
  /** Moves that take the piece somewhere it is not simply lost. */
  safe: Move[]
  /** The squares it can reach and who guards each one. */
  covered: Cover[]
}

/** Where can the piece on this square go without being lost? Null when the question has no clean answer (its side is in check). */
export function escapes(fen: string, square: Square): Escape | null {
  const piece = new Chess(fen).get(square)
  if (!piece) return null
  const pos = withTurn(fen, piece.color)
  if (!pos || pos.inCheck()) return null
  const enemy = other(piece.color)
  const safe: Move[] = []
  const covered: Cover[] = []
  for (const m of pos.moves({ square, verbose: true })) {
    const after = new Chess(m.after)
    const guards = after
      .attackers(m.to, enemy)
      .map((s) => pieceAt(after, s)!)
      .sort((a, b) => value(a.type) - value(b.type))
    const lost = guards.length > 0 && (value(guards[0].type) < value(piece.type) || after.attackers(m.to, piece.color).length === 0)
    const paysForItself = m.captured !== undefined && value(m.captured) >= value(piece.type)
    if (!lost || paysForItself) safe.push(m)
    else covered.push({ square: m.to, by: guards[0] })
  }
  return { safe, covered }
}

/** Material count from one side's point of view, in pawns. */
export function balance(fen: string, me: Color): number {
  let n = 0
  for (const ch of fen.split(' ')[0]) {
    const v = PIECE_VALUE[ch.toLowerCase()]
    if (!v || ch.toLowerCase() === 'k') continue
    n += (ch === ch.toUpperCase()) === (me === 'w') ? v : -v
  }
  return n
}

/** Worthwhile targets hit at once by the piece that just moved: two or more make a fork. */
export function forkTargets(move: Move, strict = false): Piece[] {
  const pos = new Chess(move.after)
  const mover = move.promotion ?? move.piece
  const enemy = other(move.color)
  const hit = piecesOf(pos, enemy).filter(
    (t) =>
      t.type !== 'p' &&
      pos.attackers(t.square, move.color).includes(move.to) &&
      (t.type === 'k' || value(t.type) > value(mover) || !pos.isAttacked(t.square, enemy)),
  )
  // Without a line that proves it, a fork only counts if the forking piece cannot be taken and wins more than itself.
  if (strict && (pos.isAttacked(move.to, enemy) || !hit.some((t) => t.type !== 'k' && value(t.type) > value(mover)))) return []
  return hit.length >= 2 ? hit : []
}

/** A mate along the back rank, with the king shut in by its own pieces. */
export function isBackRankMate(move: Move): boolean {
  if (!move.san.endsWith('#') || !'rq'.includes(move.promotion ?? move.piece)) return false
  const pos = new Chess(move.after)
  const king = kingOf(pos, other(move.color))
  if (!king) return false
  const [x, y] = xy(king.square)
  if (y !== (king.color === 'w' ? 0 : 7) || move.to[1] !== king.square[1]) return false
  const front = [-1, 0, 1].map((dx) => squareAt(x + dx, y + (king.color === 'w' ? 1 : -1))).filter((s): s is Square => !!s)
  return front.every((s) => pos.get(s)?.color === king.color)
}
