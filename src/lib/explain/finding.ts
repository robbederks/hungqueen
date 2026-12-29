import type { Facts } from './facts.ts'

/** The explanation is told in this order. */
export const PARTS = ['threat', 'played', 'best', 'alternative', 'verdict'] as const
export type Part = (typeof PARTS)[number]

/** One thing a detector is sure of, as a sentence or two. */
export interface Finding {
  part: Part
  /** Within a part the heaviest finding is the one that gets told. */
  weight: number
  text: string
  /** A remark that only makes sense after the main finding of that part, and is added to it. */
  needs?: Part
  /** Better than nothing, but not an explanation: told only when its part has nothing else. */
  filler?: boolean
  /** What to say when nothing is known about either move. */
  lastResort?: boolean
}

/**
 * A detector looks at the facts and reports one finding, or nothing. It never looks at what
 * other detectors said: anything two of them need lives in the facts. It may ask the engine
 * about a new position through `facts.ask`. When in doubt it stays silent.
 */
export type Detector = (f: Facts) => Finding | null | Promise<Finding | null>

export const pct = (n: number) => `${Math.round(n)}%`
