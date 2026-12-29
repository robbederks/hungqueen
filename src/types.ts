export type Site = 'lichess' | 'chesscom'
export type Speed = 'bullet' | 'blitz' | 'rapid' | 'classical' | 'daily'
export type Color = 'w' | 'b'
export type PieceLetter = 'p' | 'n' | 'b' | 'r' | 'q' | 'k'

/** Engine score. `cp` in centipawns or `mate` in moves; the point of view is stated where it is used. */
export interface Score {
  cp?: number
  mate?: number
}

export interface Profile {
  site: Site
  username: string
}

export interface LichessAnalysisEntry {
  eval?: number
  mate?: number
  best?: string
  variation?: string
}

export interface GameStats {
  userMoves: number
  inaccuracies: number
  mistakes: number
  blunders: number
  pieceMoves: Record<string, number>
  pieceErrors: Record<string, number>
}

export interface Game {
  /** `${site}:${username}/${siteGameId}` */
  id: string
  profile: string
  site: Site
  url: string
  white: string
  black: string
  whiteElo?: number
  blackElo?: number
  userColor: Color
  result: 'win' | 'loss' | 'draw'
  speed: Speed
  date: number
  opening: string
  moves: string[]
  /** Seconds left on the mover's clock after each ply. */
  clocks?: number[]
  /** Server analysis from Lichess, dropped once the game has been processed. */
  lichessAnalysis?: LichessAnalysisEntry[]
  analyzed: boolean
  analyzedBy?: 'lichess' | 'local'
  stats?: GameStats
}

export type Theme =
  | 'Missed mate'
  | 'Allowed mate'
  | 'Hung piece'
  | 'Walked into a tactic'
  | 'Free piece'
  | 'Missed tactic'
  | 'Fork'
  | 'Pin'
  | 'Skewer'
  | 'Discovered attack'
  | 'Trapped piece'
  | 'Removing the defender'
  | 'Back rank'
  | 'Promotion'
  | 'Damage control'
  | 'Positional'

export type Phase = 'opening' | 'middlegame' | 'endgame'

export interface Puzzle {
  /** `${gameId}#${ply}` */
  id: string
  profile: string
  gameId: string
  /** 0-based ply of the move you got wrong. */
  ply: number
  fen: string
  /** Position one ply earlier and the opponent move that led to `fen`, for the intro animation. */
  preFen?: string
  oppMove?: string
  played: string
  playedSan: string
  /** UCI line: your best move, their reply, your next move, ... */
  line: string[]
  lineSan: string[]
  /** Their best answer to the move you played, in SAN. */
  refutationSan: string[]
  /** How many of your own moves must be found. */
  userMoves: number
  /** Win chance (0-100) from your side with best play, and after the move you played. */
  wpBest: number
  wpPlayed: number
  severity: 'mistake' | 'blunder'
  themes: Theme[]
  piece: PieceLetter
  phase: Phase
  clock?: number
  // Copied from the game so filtering needs no join.
  speed: Speed
  date: number
  opening: string
  opponent: string
  userColor: Color
  url: string
}

export interface Progress {
  puzzleId: string
  profile: string
  /** Consecutive clean solves. */
  reps: number
  intervalDays: number
  due: number
  history: [time: number, ok: 0 | 1][]
}

export interface EvalResult {
  /** From the side to move. */
  score: Score
  pv: string[]
}

/** `onProgress` gets the score so far, from the side to move, each time the engine looks a little deeper. */
export type Evaluator = (fen: string, nodes: number, priority?: boolean, onProgress?: (score: Score) => void) => Promise<EvalResult>
