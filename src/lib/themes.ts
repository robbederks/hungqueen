import type { Phase, Theme } from '../types.ts'
import { isBackRankMate } from './explain/board.ts'
import type { Story } from './explain/facts.ts'
import { tacticIn, type Motif } from './explain/motifs.ts'

export function phaseOf(fen: string, ply: number): Phase {
  const placement = fen.split(' ')[0]
  const minorsAndMajors = (placement.match(/[nbrqNBRQ]/g) ?? []).length
  if (minorsAndMajors <= 6) return 'endgame'
  return ply < 20 ? 'opening' : 'middlegame'
}

/** What a tactic you missed is filed under. */
const MISSED: Record<Motif['kind'], Theme> = {
  fork: 'Fork',
  pin: 'Pin',
  'pinned defender': 'Pin',
  skewer: 'Skewer',
  discovered: 'Discovered attack',
  trapped: 'Trapped piece',
  'removes defender': 'Removing the defender',
  deflects: 'Removing the defender',
  hanging: 'Free piece',
  outnumbered: 'Free piece',
  check: 'Missed tactic',
}

/** Labels come from the same material count and tactic recognisers as the explanation, so the two cannot disagree. */
export function detectThemes(s: Story): Theme[] {
  const themes: Theme[] = []
  const mate = s.bestLine.find((m) => m.color === s.me && m.san.endsWith('#'))
  if (s.youMateIn !== undefined || mate) {
    themes.push('Missed mate')
    if (mate && isBackRankMate(mate)) themes.push('Back rank')
  } else if (s.gain.iPromote) {
    themes.push('Promotion')
  } else if (s.gain.net >= 2 && s.gain.won.length) {
    const tactic = tacticIn(s.bestLine, 0, s.gain.won, s.gain.captures)
    themes.push(tactic ? MISSED[tactic.motif.kind] : 'Missed tactic')
  }

  if (s.theyMateIn !== undefined) {
    themes.push('Allowed mate')
  } else if (s.loss.net <= -2 && s.loss.net < s.gain.net && s.loss.lost.length) {
    const tactic = tacticIn(s.playedLine, 1, s.loss.lost, s.loss.captures)
    const takenAtOnce = s.loss.lost[0].at === 1
    themes.push(takenAtOnce || tactic?.motif.kind === 'hanging' ? 'Hung piece' : 'Walked into a tactic')
  }

  if (!themes.length) themes.push(s.wpBest < 40 ? 'Damage control' : 'Positional')
  return themes
}
