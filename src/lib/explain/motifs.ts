import { Chess, type Move } from 'chess.js'
import type { Color } from '../../types.ts'
import { between, escapes, forkTargets, NAME, other, pieceAt, piecesOf, pinOn, pressure, value, type Cover, type Piece } from './board.ts'
import type { Unit } from './material.ts'
import { ref } from './markup.ts'

// How a line wins material. Each recogniser looks at the moves and the board and either
// recognises its pattern for certain or says nothing. They do not care which side is "you":
// the same code names the tactic you missed and the one you walked into.

export type Motif =
  | { kind: 'skewer'; move: Move; front: Piece; behind: Piece }
  | { kind: 'pin'; move: Move; pinned: Piece; behind: Piece }
  | { kind: 'pinned defender'; defender: Piece; of: Piece }
  | { kind: 'discovered'; move: Move; slider: Piece; target: Piece }
  | { kind: 'fork'; move: Move; targets: Piece[] }
  | { kind: 'removes defender'; move: Move; of: Piece }
  | { kind: 'deflects'; move: Move; defender: Piece; of: Piece }
  | { kind: 'trapped'; piece: Piece; covered: Cover[] }
  | { kind: 'hanging'; piece: Piece }
  | { kind: 'outnumbered'; piece: Piece; attackers: number; defenders: number }
  | { kind: 'check'; move: Move }

interface Case {
  line: Move[]
  /** Index of the attacker's first move. */
  from: number
  attacker: Color
  victim: Color
  /** The most valuable thing the victim loses, and the move that takes it. */
  prize: Piece
  capture: Move
  /** Attacker moves before the capture, with their index. */
  buildUp: [Move, number][]
  /** Did the prize stand on its square, untouched, from after line[i] until it was taken? */
  stood: (i: number) => boolean
}

type Recogniser = (c: Case) => Motif | null

const isSlider = (m: Move) => 'brq'.includes(m.promotion ?? m.piece)

const skewer: Recogniser = (c) => {
  for (const [m, i] of c.buildUp) {
    const flee = c.line[i + 1]
    if (!isSlider(m) || !flee || c.capture !== c.line[i + 2] || c.capture.from !== m.to) continue
    const pos = new Chess(m.after)
    const front = pieceAt(pos, flee.from)
    const gap = between(m.to, c.prize.square)
    if (!front || front.color !== c.victim || !gap?.includes(front.square)) continue
    if (gap.some((s) => s !== front.square && pos.get(s))) continue
    if (!pos.attackers(front.square, c.attacker).includes(m.to)) continue
    if (front.type === 'k' || value(front.type) > value(c.prize.type)) return { kind: 'skewer', move: m, front, behind: c.prize }
  }
  return null
}

const pin: Recogniser = (c) => {
  if ('kp'.includes(c.prize.type)) return null
  for (const [m, i] of c.buildUp) {
    if (!c.stood(i)) continue
    const now = pinOn(new Chess(m.after), c.prize.square)
    if (now?.pinner.square === m.to && !pinOn(new Chess(m.before), c.prize.square)) return { kind: 'pin', move: m, pinned: c.prize, behind: now.behind }
  }
  return null
}

/** The piece that should take back cannot, because it is pinned to its king. */
const pinnedDefender: Recogniser = (c) => {
  const before = new Chess(c.capture.before)
  const after = new Chess(c.capture.after)
  if (after.inCheck()) return null
  const guards = before.attackers(c.prize.square, c.victim).filter((s) => s !== c.prize.square)
  if (!guards.length) return null
  const replies = after.moves({ verbose: true })
  for (const s of guards) {
    const held = pinOn(before, s)
    if (held?.behind.type !== 'k' || replies.some((r) => r.from === s && r.to === c.prize.square)) return null
  }
  return { kind: 'pinned defender', defender: pieceAt(before, guards[0])!, of: c.prize }
}

const discovered: Recogniser = (c) => {
  for (const [m] of c.buildUp) {
    if (m.flags.includes('k') || m.flags.includes('q')) continue
    const before = new Chess(m.before)
    const after = new Chess(m.after)
    for (const slider of piecesOf(after, c.attacker)) {
      if (slider.square === m.to || !'brq'.includes(slider.type)) continue
      for (const target of piecesOf(after, c.victim)) {
        if (!after.attackers(target.square, c.attacker).includes(slider.square)) continue
        if (before.attackers(target.square, c.attacker).includes(slider.square)) continue
        if (!between(slider.square, target.square)?.includes(m.from)) continue
        const takesIt = target.square === c.prize.square && c.capture.from === slider.square
        const checkAndGrab = target.type === 'k' && c.capture.from === m.to
        if (takesIt || checkAndGrab) return { kind: 'discovered', move: m, slider, target }
      }
    }
  }
  return null
}

const fork: Recogniser = (c) => {
  for (const [m, i] of c.buildUp) {
    const targets = forkTargets(m)
    if (targets.some((t) => t.square === c.prize.square) && c.stood(i)) return { kind: 'fork', move: m, targets }
  }
  return null
}

const removesDefender: Recogniser = (c) => {
  for (const [m, i] of c.buildUp) {
    if (!m.captured || m.to === c.prize.square || !c.stood(i - 1)) continue
    if (new Chess(m.before).attackers(c.prize.square, c.victim).includes(m.to)) return { kind: 'removes defender', move: m, of: c.prize }
  }
  return null
}

/** A defender is made to capture somewhere else and so leaves its post. */
const deflects: Recogniser = (c) => {
  for (const [m, i] of c.buildUp) {
    const takesBack = c.line[i + 1]
    if (!takesBack?.captured || takesBack.to !== m.to || !c.stood(i - 1)) continue
    const before = new Chess(m.before)
    const defender = pieceAt(before, takesBack.from)
    if (!defender || defender.square === c.prize.square) continue
    if (!before.attackers(c.prize.square, c.victim).includes(defender.square)) continue
    if (new Chess(takesBack.after).attackers(c.prize.square, c.victim).includes(takesBack.to)) continue
    return { kind: 'deflects', move: m, defender, of: c.prize }
  }
  return null
}

const trapped: Recogniser = (c) => {
  if ('pk'.includes(c.prize.type)) return null
  for (const [m, i] of c.buildUp) {
    if (!c.stood(i) || !new Chess(m.after).isAttacked(c.prize.square, c.attacker)) continue
    const way = escapes(m.after, c.prize.square)
    return way && !way.safe.length ? { kind: 'trapped', piece: c.prize, covered: way.covered } : null
  }
  return null
}

/** Nothing clever: at the moment it is taken, the piece has too few defenders. */
const underDefended: Recogniser = (c) => {
  if (!c.stood(c.from - 1)) return null
  const before = new Chess(c.capture.before)
  const defenders = pressure(before, c.prize.square, c.victim).length
  const attackers = pressure(before, c.prize.square, c.attacker).length
  if (defenders === 0) return { kind: 'hanging', piece: c.prize }
  if (attackers > defenders && value(c.prize.type) <= value(c.capture.piece)) return { kind: 'outnumbered', piece: c.prize, attackers, defenders }
  return null
}

const withCheck: Recogniser = (c) => {
  const first = c.line[c.from]
  return first !== c.capture && first.san.includes('+') ? { kind: 'check', move: first } : null
}

/** Most specific first: the first one that is sure names the tactic. */
const RECOGNISERS: Recogniser[] = [skewer, pin, discovered, fork, deflects, removesDefender, trapped, pinnedDefender, underDefended, withCheck]

/** How does the side that moves at `from` come to win `prize`? */
export function findMotif(line: Move[], from: number, prize: Unit | undefined): Motif | null {
  if (!prize || from < 0 || from >= line.length) return null
  const attacker = line[from].color
  if (prize.trapped) return { kind: 'trapped', piece: { type: prize.type, color: other(attacker), square: prize.square }, covered: prize.trapped }
  const capture = line[prize.at]
  if (!capture || prize.at < from || capture.color !== attacker) return null
  const victim = other(attacker)
  const c: Case = {
    line,
    from,
    attacker,
    victim,
    prize: { type: prize.type, color: victim, square: prize.square },
    capture,
    buildUp: line.flatMap((m, i): [Move, number][] => (i >= from && i < prize.at && m.color === attacker ? [[m, i]] : [])),
    stood: (i) => {
      const fen = i < 0 ? line[0].before : line[i].after
      const there = new Chess(fen).get(prize.square)
      if (!there || there.color !== victim || there.type !== prize.type) return false
      return !line.slice(i + 1, prize.at).some((m) => m.to === prize.square || m.from === prize.square)
    },
  }
  for (const recognise of RECOGNISERS) {
    const found = recognise(c)
    if (found) return found
  }
  return null
}

/** "it gives check and attacks your rook on a8 at the same time" */
export function forkEffect(targets: Piece[], yours: boolean): string {
  const on = (p: Piece) => `${yours ? 'your' : 'the'} ${NAME[p.type]} on ${p.square}`
  const king = targets.find((t) => t.type === 'k')
  const rest = targets.filter((t) => t !== king)
  return king ? `it gives check and attacks ${on(rest[0])} at the same time` : `it attacks ${on(rest[0])} and ${on(rest[1])} at the same time`
}

const PLAIN: Motif['kind'][] = ['hanging', 'outnumbered', 'check']

export interface Tactic {
  motif: Motif
  /** The move that cashes it in, so the line shown can reach that far. */
  at: number
}

/**
 * The tactic behind a material gain for the side that moves at `from`. What is left after trades
 * cancel is not always where the tactic is (a piece given up and won back cancels to "a pawn"),
 * so after the main gain, look at the pieces that side captures along the way before settling
 * for a plain reason.
 */
export function tacticIn(line: Move[], from: number, units: Unit[], captures: Unit[]): Tactic | null {
  const side = line[from]?.color
  const pieces = captures.filter((u) => line[u.at]?.color === side && u.type !== 'p' && u !== units[0]).sort((a, b) => value(b.type) - value(a.type))
  for (const u of [...units.slice(0, 1), ...pieces]) {
    const motif = findMotif(line, from, u)
    if (motif && !PLAIN.includes(motif.kind)) return { motif, at: u.at }
  }
  const motif = findMotif(line, from, units[0])
  return motif && { motif, at: units[0].at }
}

export const isPlain = (t: Tactic | null) => !t || PLAIN.includes(t.motif.kind)

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)

/** One sentence for a motif. `yours` says whether the reader is the one it happens to. */
export function sayMotif(m: Motif, yours: boolean): string {
  const their = yours ? 'your' : 'the'
  const mine = yours ? 'the' : 'your'
  const on = (p: Piece) => `${their} ${NAME[p.type]} on ${p.square}`
  const guard = (p: Piece) => `${mine} ${NAME[p.type]}`
  switch (m.kind) {
    case 'skewer':
      return m.front.type === 'k'
        ? `${ref(m.move)} is a skewer: ${their} king has to step aside, and the ${NAME[m.behind.type]} behind it is lost.`
        : `${ref(m.move)} is a skewer: when ${on(m.front)} moves away, the ${NAME[m.behind.type]} behind it is lost.`
    case 'pin':
      return m.behind.type === 'k'
        ? `${ref(m.move)} pins ${on(m.pinned)} to the king, so it cannot move away.`
        : `${ref(m.move)} pins ${on(m.pinned)} to the ${NAME[m.behind.type]} behind it: moving it away would cost even more.`
    case 'pinned defender':
      return `${on(m.defender)[0].toUpperCase()}${on(m.defender).slice(1)} looks like a defender, but it is pinned to the king and cannot take back.`
    case 'discovered':
      return m.target.type === 'k'
        ? `${ref(m.move)} is a discovered check: the ${NAME[m.move.piece]} steps out of the way of the ${NAME[m.slider.type]} on ${m.slider.square}, which gives check, so the ${NAME[m.move.piece]} gets a free move.`
        : `${ref(m.move)} is a discovered attack: the ${NAME[m.move.piece]} steps out of the way, and the ${NAME[m.slider.type]} on ${m.slider.square} now attacks ${on(m.target)}.`
    case 'fork':
      return `${ref(m.move)} is a fork: ${forkEffect(m.targets, yours)}.`
    case 'removes defender':
      return `${ref(m.move)} removes the ${NAME[m.move.captured!]} that was defending ${on(m.of)}.`
    case 'deflects':
      return `${ref(m.move)} drags ${on(m.defender)} away from the defence of the ${NAME[m.of.type]} on ${m.of.square}.`
    case 'trapped': {
      const subject = `${on(m.piece)[0].toUpperCase()}${on(m.piece).slice(1)}`
      if (!m.covered.length) return `${subject} is trapped: it has no move at all.`
      if (m.covered.length > 3) return `${subject} is trapped: every square it can go to is guarded.`
      const squares = m.covered.map((c) => `${c.square} by ${guard(c.by)}`)
      if (squares.length === 1) return `${subject} is trapped: its only square, ${m.covered[0].square}, is guarded by ${guard(m.covered[0].by)}.`
      return `${subject} is trapped: ${squares[0].replace(' by ', ' is guarded by ')}${squares.length === 3 ? `, ${squares[1]}` : ''} and ${squares[squares.length - 1]}.`
    }
    case 'hanging':
      return `Nothing defends ${on(m.piece)}.`
    case 'outnumbered':
      return `${on(m.piece)[0].toUpperCase()}${on(m.piece).slice(1)} is attacked ${times(m.attackers)} and defended only ${times(m.defenders)}.`
    case 'check':
      return `${ref(m.move)} comes with check, so there is no time to save everything.`
  }
}
