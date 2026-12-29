import type { Move } from 'chess.js'
import type { Evaluator, Puzzle, Theme } from '../../types.ts'
import { detectThemes } from '../themes.ts'
import { bestDetectors } from './detectors/best.ts'
import { playedDetectors } from './detectors/played.ts'
import { threatDetectors } from './detectors/threat.ts'
import { verdictDetectors } from './detectors/verdict.ts'
import { Chess } from 'chess.js'
import { flipScore, winPct } from '../chessutil.ts'
import { sideName } from './board.ts'
import { gather, movesFrom, NODES, type Facts } from './facts.ts'
import { ref } from './markup.ts'
import { pct, PARTS, type Detector, type Finding } from './finding.ts'

// Rule-based explanations: no language model, only engine lines and the rules of chess.
// The engine says what happens, small detectors recognise why, and each one speaks only
// when it is sure. What nobody recognises is reported as the engine's preference, plainly.

export { numbered, parseMoves, plain, ref, type MoveLine, type MoveRef } from './markup.ts'

const DETECTORS: Detector[] = [...threatDetectors, ...playedDetectors, ...bestDetectors, ...verdictDetectors]

/** Pick what to tell: per part the heaviest finding, then the remarks that hang on it. */
export function compose(findings: Finding[]): string[] {
  const heaviest = (a: Finding, b: Finding) => b.weight - a.weight
  const main = new Map(PARTS.map((part) => [part, findings.filter((x) => x.part === part && !x.needs && !x.lastResort).sort(heaviest)[0]]))
  const out: string[] = []
  for (const part of PARTS) {
    const told = main.get(part)
    if (told) out.push(told.text)
    out.push(...findings.filter((x) => x.part === part && x.needs && main.get(x.needs)).sort(heaviest).map((x) => x.text))
  }
  const explained = [main.get('played'), main.get('best')].some((x) => x && !x.filler)
  if (explained) return out
  const threat = main.get('threat')
  return [...(threat ? [threat.text] : []), ...findings.filter((x) => x.lastResort).map((x) => x.text)]
}

export async function explain(f: Facts): Promise<string[]> {
  const findings = await Promise.all(DETECTORS.map((detect) => detect(f)))
  return compose(findings.filter((x): x is Finding => !!x))
}

/** Only what the move itself allows, for a move tried after the solve: the rest is already on the page. */
async function explainMove(f: Facts): Promise<string[]> {
  const findings = await Promise.all(playedDetectors.map((detect) => detect(f)))
  return compose(findings.filter((x): x is Finding => !!x)).slice(0, 2)
}

export interface Aftermath {
  /** Sentences explaining the difference. */
  why: string[]
  /** The move you played and the engine's best play for both sides after it. */
  playedLine: Move[]
  /** The best move and the engine's best play for both sides after it. */
  bestLine: Move[]
  /** The labels this puzzle deserves now that it has been looked at properly. */
  themes: Theme[]
}

/** Search both moves, collect the facts and explain the difference. */
export async function explainPuzzle(p: Puzzle, evaluate: Evaluator): Promise<Aftermath> {
  const facts = await gather(p, evaluate)
  if (!facts) return { why: [], playedLine: [], bestLine: [], themes: p.themes }
  return { why: await explain(facts), playedLine: facts.playedLine, bestLine: facts.bestLine, themes: detectThemes(facts) }
}

export interface Tryout {
  /** The tried moves and the engine's best play for both sides after them. */
  line: Move[]
  /** What the try does to your chances, and why when that can be told. */
  why: string[]
}

/** A try this close to the best move, in points of win chance, is as good as it. */
const AS_GOOD = 5

/**
 * Play out and explain moves tried from the puzzle position: `moves` are played as given, then the
 * engine takes over. A single first move is explained against the best move exactly like the game
 * move is; deeper tries get the engine's line and the number. `onProgress` reports your win chance
 * while the engine is still looking.
 */
export async function explainTry(p: Puzzle, moves: string[], evaluate: Evaluator, onProgress?: (chance: number) => void): Promise<Tryout> {
  const forced = movesFrom(p.fen, moves)
  const last = forced[forced.length - 1]
  if (!last || forced.length !== moves.length) return { line: forced, why: [] }
  // The score is from the side to move after the try; turn it into your chance.
  const mine = (score: { cp?: number; mate?: number }) => winPct(last.color === p.userColor ? flipScore(score) : score)
  const watch = onProgress && { fen: last.after, onProgress: (s: { cp?: number; mate?: number }) => onProgress(mine(s)) }

  if (forced.length === 1 && moves[0] !== p.line[0]) {
    const facts = await gather({ ...p, played: moves[0] }, evaluate, watch)
    if (facts) {
      const { best, played } = facts.measured
      if (best - played < AS_GOOD) return { line: facts.playedLine, why: [`${ref(last)} is as good as the best move: it leaves you at ${pct(played)}, ${ref(facts.best)} at ${pct(best)}.`] }
      const told = await explainMove({ ...facts, wpBest: best, wpPlayed: played })
      return { line: facts.playedLine, why: [`${ref(last)} leaves you at ${pct(played)}; ${ref(facts.best)} keeps ${pct(best)}.`, ...told] }
    }
  }

  const end = new Chess(last.after)
  const mover = last.color === p.userColor ? '' : ` for ${sideName(last.color)}`
  if (end.isGameOver()) {
    const chance = end.isCheckmate() ? (last.color === p.userColor ? 100 : 0) : 50
    onProgress?.(chance)
    return { line: forced, why: [`${ref(last)}${mover} ends the game: ${end.isCheckmate() ? 'checkmate' : 'a draw'}.`] }
  }
  const found = await evaluate(last.after, NODES, true, watch?.onProgress)
  return { line: [...forced, ...movesFrom(last.after, found.pv)], why: [`${ref(last)}${mover} leaves you at ${pct(mine(found.score))}.`] }
}
