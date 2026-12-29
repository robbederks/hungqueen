import { Chess } from 'chess.js'
import { uciOf, winPct, flipScore } from '../../chessutil.ts'
import { forkTargets, NAME, sideName, value } from '../board.ts'
import { startsWithThreat, threatMatters } from '../facts.ts'
import type { Detector } from '../finding.ts'
import { numbered } from '../markup.ts'
import { describe, shown, tally } from '../material.ts'
import { forkEffect, sayMotif } from '../motifs.ts'

/** What the opponent is up to before you move, found by letting them move twice. */
const theirThreat: Detector = (f) => {
  const t = f.threat
  if (!t || !threatMatters(f)) return null
  const them = sideName(f.them)
  if (t.mateIn !== undefined) {
    const line = numbered(t.line.slice(0, t.mateIn * 2 - 1))
    return { part: 'threat', weight: 50, text: `${them} is threatening ${t.mateIn === 1 ? 'mate' : `mate in ${t.mateIn}`}: ${line}.` }
  }
  // A fork is worth naming even when the engine would cash in differently.
  const forked = forkTargets(t.line[0], true)
  if (forked.length) return { part: 'threat', weight: 50, text: `${them} is threatening ${numbered(t.line.slice(0, 1))}, a fork: ${forkEffect(forked, true)}.` }
  if (t.out.theyPromote && !t.out.lost.length) return { part: 'threat', weight: 50, text: `${them} is threatening to promote a pawn: ${numbered(t.line.slice(0, 5))}.` }
  // Only as far as the capture and the recapture, if there is one: what comes after is no longer the threat.
  const prize = t.out.lost[0]
  const brief = t.line.slice(0, prize.at + 2)
  const short = tally(brief, f.me)
  if (!short.lost.length) return null
  const line = brief.slice(0, short.upTo + 1)
  const how = t.motif ? ` ${sayMotif(t.motif, true)}` : ''
  return { part: 'threat', weight: 50, text: `${them} is threatening ${numbered(line)}, winning ${describe(short.lost, short.won)}.${how}` }
}

/**
 * When even the best move lets the threat through, the question is "why not just defend?".
 * Try the defences a person would reach for and show what happens to them.
 */
const naturalDefences: Detector = async (f) => {
  const t = f.threat
  if (!t || t.mateIn !== undefined || !threatMatters(f) || !startsWithThreat(f, f.bestLine)) return null
  const prize = t.out.lost[0]
  if (!prize || !t.line[0].captured) return null
  const key = t.line[0].to
  const pos = new Chess(f.fen)
  const guards = pos.attackers(key, f.me).length
  const candidates = pos
    .moves({ verbose: true })
    .filter((m) => uciOf(m) !== uciOf(f.played) && uciOf(m) !== uciOf(f.best))
    .map((m) => {
      const after = new Chess(m.after)
      const defends = m.from !== key && after.attackers(key, f.me).length > guards
      const stepsAway = m.from === prize.square
      // A piece that defends by putting itself en prise is not a defence anyone needs explained.
      const takers = after.attackers(m.to, f.them).map((s) => value(after.get(s)!.type))
      const sound = m.piece === 'k' || !takers.length || (after.attackers(m.to, f.me).length > 0 && Math.min(...takers) >= value(m.piece))
      return { m, rank: !sound ? 0 : defends ? 2 : stepsAway ? 1 : 0 }
    })
    .filter((c) => c.rank > 0)
    .sort((x, y) => y.rank - x.rank)
    .slice(0, 2)

  const bestNow = f.bestLine[1] ? await f.ask(f.best.after) : null
  const failures: string[] = []
  for (const { m } of candidates) {
    const reply = await f.ask(m.after)
    if (!reply) continue
    const line = [m, ...reply.line]
    const out = tally(line, f.me)
    const worse = bestNow ? winPct(flipScore(bestNow.score)) - winPct(flipScore(reply.score)) >= 5 : false
    if (!worse || out.net > -1 || out.net >= f.gain.net) continue
    failures.push(`${numbered(shown(line, out))} loses ${describe(out.lost, out.won)}`)
  }
  if (!failures.length) return null
  const lead = candidates.every((c) => c.rank === 2)
    ? `Defending ${key} does not work either`
    : candidates.every((c) => c.rank === 1)
      ? `Moving the ${NAME[prize.type]} away does not work either`
      : 'The obvious defences do not work either'
  return { part: 'alternative', weight: 50, text: `${lead}: ${failures.join(', and ')}.` }
}

export const threatDetectors: Detector[] = [theirThreat, naturalDefences]
