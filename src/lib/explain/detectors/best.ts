import { Chess } from 'chess.js'
import { isBackRankMate, NAME, sideName, value } from '../board.ts'
import { startsWithThreat, threatMatters, type Facts } from '../facts.ts'
import { pct, type Detector } from '../finding.ts'
import { numbered, ref } from '../markup.ts'
import { describe, listUnits, shown, tally } from '../material.ts'
import { findMotif, isPlain, sayMotif, tacticIn } from '../motifs.ts'

const mates: Detector = (f) => {
  if (f.youMateIn === undefined) return null
  if (f.youMateIn === 1) return { part: 'best', weight: 100, text: `${ref(f.best)} is checkmate.` }
  // A long mate is shown by its first moves; nobody reads twenty.
  if (f.youMateIn > 4) return { part: 'best', weight: 100, text: `${ref(f.best)} starts a forced mate in ${f.youMateIn}: ${numbered(f.bestLine.slice(0, 7))}, and it goes on.` }
  const line = f.bestLine.slice(0, Math.min(f.bestLine.length, f.youMateIn * 2 - 1))
  const backRank = isBackRankMate(line[line.length - 1]) ? ' It is a back-rank mate: the king is shut in by its own pieces.' : ''
  return { part: 'best', weight: 100, text: `${ref(f.best)} forces mate in ${f.youMateIn}: ${numbered(line)}.${backRank}` }
}

/** They just took something and the best move is to take back. Not a tactic, and it should not be sold as one. */
const takesBack: Detector = (f) => {
  const taken = f.prev?.captured
  if (!f.prev || !taken || f.best.to !== f.prev.to || f.played.to === f.prev.to || f.youMateIn !== undefined || f.gain.net >= 1) return null
  return {
    part: 'best',
    weight: 95,
    text: `${ref(f.best)} simply takes back: ${sideName(f.them)} had just captured your ${NAME[taken]} on ${f.prev.to}.`,
  }
}

/** You took back at once; better was to slip in a stronger move first and take back afterwards. */
const inBetweenMove: Detector = (f) => {
  const square = f.prev?.captured ? f.prev.to : null
  if (!square || f.played.to !== square || f.best.to === square || f.youMateIn !== undefined) return null
  const later = f.bestLine.slice(2, 6).find((m) => m.color === f.me && m.captured && m.to === square)
  const forcing = f.best.san.includes('+') || !!f.best.captured
  if (!later || !forcing || f.gain.net <= f.loss.net) return null
  const first = f.best.captured ? `take the ${NAME[f.best.captured]}` : 'give check'
  const line = numbered(f.bestLine.slice(0, f.bestLine.indexOf(later) + 1))
  return {
    part: 'best',
    weight: 90,
    text: `${ref(f.best)} is an in-between move: the recapture on ${square} does not run away, so you ${first} first and take back afterwards: ${line}.`,
  }
}

const promotes: Detector = (f) => {
  if (!f.gain.iPromote || f.youMateIn !== undefined) return null
  const upTo = f.bestLine.findIndex((m) => m.color === f.me && m.promotion)
  return { part: 'best', weight: 88, text: `${ref(f.best)} gets a pawn through to promotion: ${numbered(f.bestLine.slice(0, upTo + 1))}.` }
}

/** The threat cannot be stopped, so the best move lets it happen and collects more than it gives. */
const letsItHappen: Detector = (f) => {
  if (!f.threat || !threatMatters(f) || !startsWithThreat(f, f.bestLine) || f.youMateIn !== undefined) return null
  const { lost, won, net } = f.gain
  if (!lost.length || net < f.loss.net) return null
  const upTo = Math.max(f.gain.upTo, ...lost.filter((u) => !u.trapped).map((u) => u.at))
  const first = f.best.captured ? `, but it takes the ${NAME[f.best.captured]} first` : ', but it gets the most in return'
  const trapped = won.find((u) => u.trapped)
  const motif = trapped && findMotif(f.bestLine, 0, trapped)
  const count = won.length ? `Count it up: you give ${listUnits(lost)} and get ${listUnits(won)}.` : `It still costs ${listUnits(lost)}, and that is the cheapest way out.`
  return {
    part: 'best',
    weight: 85,
    text: `${ref(f.best)} cannot stop that either${first}: ${numbered(f.bestLine.slice(0, upTo + 1))}. ${motif ? `${sayMotif(motif, false)} ` : ''}${count}`,
  }
}

const winsMaterial: Detector = async (f) => {
  if (f.gain.net < 1 || !f.gain.won.length || f.youMateIn !== undefined) return null
  const prize = f.gain.won[0]
  const tactic = tacticIn(f.bestLine, 0, f.gain.won, f.gain.captures)
  const how = tactic ? ` ${sayMotif(tactic.motif, false)}` : ''
  // A gain that only shows up deep in the line is true, but when your move lost a piece, saving that piece is the better story.
  const weight = prize.at <= 4 ? 80 : 55
  const clever = tactic && !isPlain(tactic)
  const takeBack = await whyNotTakeBack(f)
  const moves = takeBack && !clever ? f.bestLine.slice(0, f.gain.upTo + 1) : shown(f.bestLine, f.gain, clever ? tactic.at : 0)
  return { part: 'best', weight, text: `${ref(f.best)} wins ${describe(f.gain.won, f.gain.lost)}: ${numbered(moves)}.${how}${takeBack}` }
}

/** The best move takes something that looks defended, and the engine does not take back. Show what taking back runs into. */
async function whyNotTakeBack(f: Facts): Promise<string> {
  const reply = f.bestLine[1]
  if (!f.best.captured || !reply || reply.to === f.best.to) return ''
  const pos = new Chess(f.best.after)
  const recaptures = pos.moves({ verbose: true }).filter((m) => m.to === f.best.to && m.captured)
  if (!recaptures.length) return ''
  const back = recaptures.sort((a, b) => value(a.piece) - value(b.piece))[0]
  const after = await f.ask(back.after)
  if (!after) return ''
  const line = [f.best, back, ...after.line]
  const out = tally(line, f.me)
  if (out.net < 1 && after.score.mate === undefined) return ''
  if (after.score.mate !== undefined) return after.score.mate > 0 && after.score.mate <= 3 ? ` Taking back loses to mate: ${numbered(line.slice(1, after.score.mate * 2 + 1))}.` : ''
  if (out.upTo < 2) return ''
  const tactic = tacticIn(line, 2, out.won, out.captures)
  const clever = tactic && !isPlain(tactic)
  return ` Taking back does not help: ${numbered(shown(line, out, clever ? tactic.at : 0).slice(1))}.${clever ? ` ${sayMotif(tactic.motif, false)}` : ''}`
}

/** They were threatening something and the best move deals with it in a way the board shows. */
const answersThreat: Detector = (f) => {
  const t = f.threat
  const prize = t?.out.lost[0]
  if (!t || !prize || !threatMatters(f) || startsWithThreat(f, f.bestLine) || f.youMateIn !== undefined) return null
  // Saving a queen matters more than the pawn the same move happens to win later.
  const said = (text: string) => ({ part: 'best' as const, weight: -t.out.net > f.gain.net ? 82 : 58, text })
  if (f.best.from === prize.square) {
    return said(f.best.captured ? `${ref(f.best)} takes the ${NAME[f.best.captured]}, which also gets your ${NAME[prize.type]} out of danger.` : `${ref(f.best)} moves the ${NAME[prize.type]} out of danger.`)
  }
  if (f.best.to === t.line[0].from) return said(`${ref(f.best)} takes the ${NAME[t.line[0].piece]} that was making the threat.`)
  const guards = (fen: string) => new Chess(fen).attackers(prize.square, f.me).length
  if (guards(f.best.after) > guards(f.fen)) return said(`${ref(f.best)} gives your ${NAME[prize.type]} on ${prize.square} another defender.`)
  return null
}

/** The played move lost a piece that was standing there. What does the best move do for that piece? */
const savesThePiece: Detector = (f) => {
  const target = f.target
  const reply = f.playedLine[1]
  if (!target || f.gain.net <= f.loss.net || f.youMateIn !== undefined || f.theyMateIn !== undefined) return null
  // You put the piece where it could be taken. The best move simply does not do that, and there is no more to it.
  if (target.square === f.played.to) return null
  const piece = `${NAME[target.type]} on ${target.square}`
  const before = new Chess(f.fen)
  const said = (text: string) => ({ part: 'best' as const, weight: 60, text })
  if (f.best.from === target.square) return said(`${ref(f.best)} moves the ${NAME[target.type]} out of danger.`)
  if (reply && f.best.to === reply.from) return said(`${ref(f.best)} takes the ${NAME[reply.piece]} that was about to cause the trouble.`)
  const probe = f.probe && f.probe.length > 1 && f.probe[0].captured === reply?.captured ? f.probe : null
  const fizzles = probe && tally(probe, f.me).net >= 0 ? numbered(probe.slice(0, 4)) : null
  const defendersBefore = before.attackers(target.square, f.me).length
  const defendersAfter = new Chess(f.best.after).attackers(target.square, f.me).length
  if (before.get(target.square) && defendersAfter > defendersBefore) {
    return said(`${ref(f.best)} gives your ${piece} another defender${fizzles ? `, so ${ref(probe![0])} no longer wins anything: ${fizzles}.` : '.'}`)
  }
  if (fizzles) return said(`After ${ref(f.best)} the same idea no longer works: ${fizzles}.`)
  if (f.gain.lost.length) return null
  return said(`${ref(f.best)} keeps everything protected: ${numbered(f.bestLine.slice(0, 5))}.`)
}

/** Something was said about your move but nothing concrete about the best one: at least show it. */
const engineChoice: Detector = (f) => ({
  part: 'best',
  weight: 1,
  filler: true,
  text: `The engine's choice was ${numbered(f.bestLine.slice(0, 5))}, which keeps you at ${pct(f.wpBest)}.`,
})

export const bestDetectors: Detector[] = [mates, takesBack, inBetweenMove, promotes, letsItHappen, winsMaterial, savesThePiece, answersThreat, engineChoice]
