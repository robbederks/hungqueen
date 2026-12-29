import { pct, type Detector } from '../finding.ts'
import { numbered, ref } from '../markup.ts'
import { deficit } from '../material.ts'

/** The best move was not a good move, only the least bad one. Say so, instead of presenting it as a win. */
const damageControl: Detector = (f) => {
  if (f.wpBest >= 40 || f.youMateIn !== undefined) return null
  const already = f.balance < 0 ? deficit(-f.balance) : 'worse'
  return {
    part: 'verdict',
    weight: 50,
    text: `You were already ${already} here, so this is about limiting the damage: ${ref(f.best)} keeps you at ${pct(f.wpBest)}, ${ref(f.played)} drops you to ${pct(f.wpPlayed)}.`,
  }
}

/** Nothing concrete to point at. Show both lines and the engine's numbers, and do not pretend to know more. */
const enginePrefers: Detector = (f) => {
  const material = [f.loss, f.gain].some((o) => o.lost.length || o.won.length)
  const opening = material ? 'Counting material does not settle this one.' : 'No tactic decides this one, it is a positional call.'
  return {
    part: 'verdict',
    weight: 0,
    lastResort: true,
    text: `${opening} After ${numbered(f.playedLine.slice(0, 4))} the engine gives you ${pct(f.wpPlayed)}; after ${numbered(f.bestLine.slice(0, 4))} it gives you ${pct(f.wpBest)}.`,
  }
}

export const verdictDetectors: Detector[] = [damageControl, enginePrefers]
