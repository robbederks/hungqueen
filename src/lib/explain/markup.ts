import type { Move } from 'chess.js'

// Moves inside explanation text carry the positions around them, so the page can show them on a board.

/** A move inside explanation text: [[san|fen before|fen after|from+to]]. */
export const ref = (m: Move) => `[[${m.san}|${m.before}|${m.after}|${m.from}${m.to}]]`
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

/** "17. Qxb7 Rb8 18. Qa6", numbered from the position the first move is played in. */
export function numbered(moves: Move[]): string {
  if (!moves.length) return ''
  const parts = moves[0].before.split(' ')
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
