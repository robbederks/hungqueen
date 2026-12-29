import type { Move } from 'chess.js'
import type { Evaluator, Puzzle, Theme } from '../../types.ts'
import { detectThemes } from '../themes.ts'
import { bestDetectors } from './detectors/best.ts'
import { playedDetectors } from './detectors/played.ts'
import { threatDetectors } from './detectors/threat.ts'
import { verdictDetectors } from './detectors/verdict.ts'
import { gather, type Facts } from './facts.ts'
import { PARTS, type Detector, type Finding } from './finding.ts'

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
