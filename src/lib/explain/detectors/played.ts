import { Chess } from 'chess.js'
import { between, isBackRankMate, NAME, pieceAt, sideName } from '../board.ts'
import { startsWithThreat, threatMatters, type Facts } from '../facts.ts'
import type { Detector } from '../finding.ts'
import { numbered, ref } from '../markup.ts'
import { describe, shown } from '../material.ts'
import { isPlain, sayMotif, tacticIn } from '../motifs.ts'

const allowsMate: Detector = (f) => {
  if (f.theyMateIn === undefined || f.playedLine.length < 2) return null
  if (f.theyMateIn > 4) return { part: 'played', weight: 100, text: `${ref(f.played)} allows a forced mate in ${f.theyMateIn}: ${numbered(f.playedLine.slice(0, 7))}, and it goes on.` }
  const line = f.playedLine.slice(0, Math.min(f.playedLine.length, f.theyMateIn * 2))
  const mate = line[line.length - 1]
  const backRank = isBackRankMate(mate) ? ' It is a back-rank mate: your king is shut in by its own pieces.' : ''
  return {
    part: 'played',
    weight: 100,
    text: `${ref(f.played)} allows ${f.theyMateIn === 1 ? 'checkmate' : `mate in ${f.theyMateIn}`}: ${numbered(line)}.${backRank}`,
  }
}

const stalemates: Detector = (f) => {
  if (!new Chess(f.played.after).isStalemate() || f.wpBest < 60) return null
  return { part: 'played', weight: 100, text: `${ref(f.played)} is stalemate: ${sideName(f.them)} has no legal move, so the game is a draw.` }
}

const letsThemPromote: Detector = (f) => {
  if (f.theyMateIn !== undefined || !f.loss.theyPromote || f.gain.theyPromote) return null
  return { part: 'played', weight: 90, text: `${ref(f.played)} lets ${sideName(f.them)} promote a pawn: ${numbered(f.playedLine.slice(0, 7))}.` }
}

/** They had just taken something and your move did not take back. */
const doesNotTakeBack: Detector = (f) => {
  const owed = f.loss.lost.find((u) => u.at < 0)
  if (!owed || !f.prev || f.theyMateIn !== undefined || f.loss.net >= f.gain.net) return null
  return {
    part: 'played',
    weight: 85,
    text: `${sideName(f.them)} had just taken your ${NAME[owed.type]} on ${owed.square}. ${ref(f.played)} does not take back, and you never get it back: ${numbered(f.playedLine.slice(0, 4))}.`,
  }
}

/** What your own move did to make the loss possible, when the board shows it plainly. */
function blame(f: Facts): string | null {
  const target = f.target
  const reply = f.playedLine[1]
  if (!target || !reply) return null
  const piece = `${NAME[target.type]} on ${target.square}`
  if (reply.captured && reply.to === target.square && target.square === f.played.to) return `The ${NAME[target.type]} can simply be taken on ${target.square}.`
  const before = new Chess(f.fen)
  const after = new Chess(f.played.after)
  if (target.square === f.played.to) return null
  if (before.attackers(target.square, f.me).includes(f.played.from) && !after.attackers(target.square, f.me).includes(f.played.to)) {
    return `It takes the ${NAME[f.played.piece]} away from the defence of your ${piece}.`
  }
  for (const s of after.attackers(target.square, f.them)) {
    const attacker = pieceAt(after, s)!
    if (before.attackers(target.square, f.them).includes(s) || !between(s, target.square)?.includes(f.played.from)) continue
    return `It opens the line from the ${NAME[attacker.type]} on ${s} to your ${piece}.`
  }
  return null
}

const losesMaterial: Detector = (f) => {
  // Only when the numbers add up: the played line has to come out worse than the best line.
  if (f.theyMateIn !== undefined || f.loss.net > -1 || !f.loss.lost.length || f.playedLine.length < 2) return null
  // Further out than three moves each, the engine's line is one of many and proves little.
  if (f.loss.lost[0].at < 0 || f.loss.lost[0].at > 6) return null
  if (f.youMateIn === undefined && f.loss.net >= f.gain.net) return null
  const tactic = tacticIn(f.playedLine, 1, f.loss.lost, f.loss.captures)
  const clever = tactic && !isPlain(tactic)
  const how = (clever ? sayMotif(tactic.motif, true) : null) ?? blame(f) ?? (tactic ? sayMotif(tactic.motif, true) : '')
  const line = numbered(shown(f.playedLine, f.loss, clever ? tactic.at : 0))
  const what = describe(f.loss.lost, f.loss.won)
  // When the threat has been described and simply happens, all that is left to say is that it was not stopped.
  const told = threatMatters(f) ? f.threat : null
  if (told && startsWithThreat(f, f.playedLine) && told.out.lost[0]?.square === f.loss.lost[0].square) {
    return { part: 'played', weight: 80, text: `${ref(f.played)} does nothing about it and loses ${what}: ${numbered(shown(f.playedLine, f.loss))}.` }
  }
  const repeats = !!told?.motif && sayMotif(told.motif, true) === how
  return { part: 'played', weight: 80, text: `${ref(f.played)} loses ${what}: ${line}.${how && !repeats ? ` ${how}` : ''}` }
}

/** Your move lost nothing, it only let the opponent tidy up. */
const letsThemOffTheHook: Detector = (f) => {
  const prize = f.gain.won[0]
  const reply = f.playedLine[1]
  if (!prize || !reply || f.gain.net < 1 || f.loss.net < 0 || f.theyMateIn !== undefined || prize.trapped) return null
  if (reply.from !== prize.square || reply.captured || prize.at > 2) return null
  return { part: 'played', weight: 20, text: `After ${ref(f.played)}, ${ref(reply)} gets the ${NAME[prize.type]} out of danger.` }
}

const doublesPawns: Detector = (f) => {
  for (const m of f.playedLine.slice(1, 5)) {
    if (m.color !== f.me || m.piece !== 'p' || !m.captured) continue
    const file = m.to[0]
    const pawns = new Chess(m.after)
      .board()
      .flat()
      .filter((p) => p && p.color === f.me && p.type === 'p' && p.square[0] === file).length
    if (pawns >= 2) return { part: 'played', weight: 10, needs: 'played', text: `It also leaves you with doubled pawns on the ${file}-file.` }
  }
  return null
}

export const playedDetectors: Detector[] = [allowsMate, stalemates, letsThemPromote, doesNotTakeBack, losesMaterial, letsThemOffTheHook, doublesPawns]
