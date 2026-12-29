import { Chess, type Move } from 'chess.js'
import type { Color, Evaluator, Puzzle, Score } from '../../types.ts'
import { flipScore, playUci, uciOf, winPct } from '../chessutil.ts'
import { afterPass, balance, other } from './board.ts'
import { claimLoose, tally, type Outcome, type Unit } from './material.ts'
import { findMotif, type Motif } from './motifs.ts'

// Everything the detectors get to look at. `Story` is what the two lines alone tell us and
// needs no engine; `Facts` adds what a few extra searches find out.

export interface Story {
  fen: string
  me: Color
  them: Color
  /** The opponent's move that led to this position, when known. */
  prev: Move | null
  played: Move
  best: Move
  /** The move you played and best play after it; the best move and best play after it. */
  playedLine: Move[]
  bestLine: Move[]
  /** Material over each line, from your side. */
  loss: Outcome
  gain: Outcome
  /** The piece of yours that the played line loses, if it was standing there right after your move. */
  target: Unit | null
  /** They mate in this many moves after your move; you mate in this many, counting the best move. */
  theyMateIn?: number
  youMateIn?: number
  /** Win chance, 0-100, with the best move and with yours. */
  wpBest: number
  wpPlayed: number
  /** Material before the move, in pawns, from your side. */
  balance: number
}

export interface StoryInput {
  fen: string
  me: Color
  prev?: Move | null
  playedLine: Move[]
  bestLine: Move[]
  theyMateIn?: number
  youMateIn?: number
  wpBest: number
  wpPlayed: number
}

export function story(x: StoryInput): Story {
  // If they just took something and the best move takes back, both lines start one capture behind.
  const prev = x.prev ?? null
  const owed: Unit | undefined = prev?.captured && x.bestLine[0].to === prev.to ? { type: prev.captured, square: prev.to, at: -1 } : undefined
  const loss = tally(x.playedLine, x.me, owed)
  const top = loss.lost[0]
  const after = top && new Chess(x.playedLine[0].after).get(top.square)
  const stood = !!after && after.color === x.me && after.type === top.type
  const untouched = !!top && !x.playedLine.slice(1, top.at).some((m) => m.to === top.square || m.from === top.square)
  return {
    fen: x.fen,
    me: x.me,
    them: other(x.me),
    prev,
    played: x.playedLine[0],
    best: x.bestLine[0],
    playedLine: x.playedLine,
    bestLine: x.bestLine,
    loss,
    gain: tally(x.bestLine, x.me, owed),
    target: stood && untouched ? top : null,
    theyMateIn: x.theyMateIn,
    youMateIn: x.youMateIn,
    wpBest: x.wpBest,
    wpPlayed: x.wpPlayed,
    balance: balance(x.fen, x.me),
  }
}

export interface Searched {
  line: Move[]
  /** From the side to move in the position searched. */
  score: Score
}

export interface Threat {
  /** What they would play if you passed, starting with their move. */
  line: Move[]
  out: Outcome
  mateIn?: number
  motif: Motif | null
}

export interface Facts extends Story {
  /** What the opponent is threatening in the puzzle position, if it is worth talking about. */
  threat: Threat | null
  /** Their refuting move tried against the best move instead, when it is legal there. */
  probe?: Move[]
  /** Win chance after each of the two moves, measured here with the same search for both. */
  measured: { best: number; played: number }
  /** Engine's best play from a position, for detectors that need to look somewhere new. Repeated questions cost nothing. */
  ask: (fen: string) => Promise<Searched | null>
}

export const NODES = 300_000
const EXTRA_NODES = 150_000

export function movesFrom(fen: string, ucis: string[]): Move[] {
  const chess = new Chess(fen)
  const out: Move[] = []
  for (const u of ucis) {
    const m = playUci(chess, u)
    if (!m) break
    out.push(m)
  }
  return out
}

/** A threat is worth telling when it is short enough to follow and one of the two moves has something to do with it. */
export function threatMatters(f: Facts): boolean {
  const t = f.threat
  if (!t || (t.mateIn === undefined && t.out.upTo > 2)) return false
  const prize = t.out.lost[0]
  return (
    startsWithThreat(f, f.playedLine) ||
    startsWithThreat(f, f.bestLine) ||
    (!!prize && f.loss.lost[0]?.square === prize.square) ||
    f.best.to === t.line[0].from ||
    (!!prize && f.best.from === prize.square)
  )
}

/** Does this line open with the move they are threatening? */
export const startsWithThreat = (f: Facts, line: Move[]) => !!f.threat && !!line[1] && uciOf(line[1]) === uciOf(f.threat.line[0])

/** A position whose search should report its score as it goes, for a live eval bar. */
export interface Watch {
  fen: string
  onProgress: (score: Score) => void
}

/** Run the searches (about a second and a half) and collect the facts. */
export async function gather(p: Puzzle, evaluate: Evaluator, watch?: Watch): Promise<Facts | null> {
  const a = new Chess(p.fen)
  const played = playUci(a, p.played)
  const b = new Chess(p.fen)
  const best = playUci(b, p.line[0])
  if (!played || !best) return null

  const asked = new Map<string, Promise<Searched | null>>()
  const search = (fen: string, nodes: number) => {
    let hit = asked.get(fen)
    if (!hit) {
      hit = new Chess(fen).isGameOver() ? Promise.resolve(null) : evaluate(fen, nodes, true, fen === watch?.fen ? watch.onProgress : undefined).then((r) => ({ line: movesFrom(fen, r.pv), score: r.score }))
      asked.set(fen, hit)
    }
    return hit
  }
  const ask = (fen: string) => search(fen, EXTRA_NODES)
  /** Your win chance in a position where it is their move. */
  const chance = (pos: Chess, found: Searched | null) => (found ? winPct(flipScore(found.score)) : pos.isCheckmate() ? 100 : 50)

  const pass = afterPass(p.fen)
  const [refuted, continued, passed] = await Promise.all([search(a.fen(), NODES), search(b.fen(), NODES), pass ? ask(pass.fen()) : null])

  /** A short line that stops on a capture is not finished: look a little further. */
  const settle = async (line: Move[]) => {
    if (!line[line.length - 1].captured || line.length > 10) return line
    const more = await ask(line[line.length - 1].after)
    return more ? [...line, ...more.line] : line
  }
  const [playedLine, bestLine] = await Promise.all([settle([played, ...(refuted?.line ?? [])]), settle([best, ...(continued?.line ?? [])])])

  // Would their refutation also work against the best move?
  let probe: Move[] | undefined
  const reply = playedLine[1]
  if (reply && bestLine[1] && uciOf(reply) === uciOf(bestLine[1])) probe = bestLine.slice(1)
  else if (reply) {
    const c = new Chess(b.fen())
    const same = playUci(c, uciOf(reply))
    if (same) probe = [same, ...((await ask(c.fen()))?.line ?? [])]
  }

  const theirMate = a.isCheckmate() ? undefined : refuted?.score.mate
  const myMate = b.isCheckmate() ? 1 : continued?.score.mate !== undefined && continued.score.mate < 0 ? -continued.score.mate + 1 : undefined
  const facts = story({
    fen: p.fen,
    me: p.userColor,
    prev: p.preFen && p.oppMove ? playUci(new Chess(p.preFen), p.oppMove) : null,
    playedLine,
    bestLine,
    theyMateIn: theirMate !== undefined && theirMate > 0 ? theirMate : undefined,
    youMateIn: myMate,
    wpBest: p.wpBest,
    wpPlayed: p.wpPlayed,
  })

  // A piece that stays stuck to the end of a long line without being taken counts as lost only if the
  // engine's own verdict says so: its score must sit closer to the count with the piece gone than with it alive.
  const believe = (out: Outcome, searched: Searched | null | undefined): Outcome => {
    if (!out.loose.length || searched?.score.cp === undefined) return out
    const verdict = -searched.score.cp / 100
    const gone = claimLoose(out)
    return Math.abs(verdict - (facts.balance + gone.net)) < Math.abs(verdict - (facts.balance + out.net)) ? gone : out
  }
  facts.loss = believe(facts.loss, refuted)
  facts.gain = believe(facts.gain, continued)

  let threat: Threat | null = null
  if (passed?.line.length) {
    const out = tally(passed.line, p.userColor)
    const mateIn = passed.score.mate !== undefined && passed.score.mate > 0 && passed.score.mate <= 3 ? passed.score.mate : undefined
    // Passing always costs something. It is a threat when it costs material or the king.
    const withBest = continued ? winPct(flipScore(continued.score)) : p.wpBest
    const drop = withBest - winPct(flipScore(passed.score))
    if (mateIn !== undefined || (out.net <= -1 && drop >= 10)) threat = { line: passed.line, out, mateIn, motif: findMotif(passed.line, 0, out.lost[0]) }
  }

  return { ...facts, threat, probe, ask, measured: { best: chance(b, continued), played: chance(a, refuted) } }
}
