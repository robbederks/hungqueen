import type { Progress, Puzzle } from '../types.ts'

const DAY = 86_400_000
/** Days until the next review after 1, 2, 3, ... clean solves in a row. */
const STEPS = [1, 3, 7, 16, 35, 80]
export const MASTERED_DAYS = 16

/** Miss it and it comes back in ten minutes; solve it cleanly and it drifts further away each time. */
export function review(prev: Progress | undefined, puzzle: Puzzle, ok: boolean, now = Date.now()): Progress {
  const reps = ok ? (prev?.reps ?? 0) + 1 : 0
  const intervalDays = ok ? STEPS[Math.min(reps, STEPS.length) - 1] : 0
  return {
    puzzleId: puzzle.id,
    profile: puzzle.profile,
    reps,
    intervalDays,
    due: ok ? now + intervalDays * DAY : now + 10 * 60_000,
    history: [...(prev?.history ?? []), [now, ok ? 1 : 0]],
  }
}

const dayKey = (t: number) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

/** Consecutive days with at least one attempt, ending today or yesterday. */
export function streak(progress: Progress[], now = Date.now()): number {
  const days = new Set(progress.flatMap((p) => p.history.map(([t]) => dayKey(t))))
  let t = now
  if (!days.has(dayKey(t))) t -= DAY
  let n = 0
  while (days.has(dayKey(t))) {
    n++
    t -= DAY
  }
  return n
}
