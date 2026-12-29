import { Chess } from 'chess.js'
import type { Game, LichessAnalysisEntry, Profile, Speed } from '../types.ts'
import { openingFamily } from './chessutil.ts'

export interface ImportOptions {
  max: number
  speeds: Speed[]
  signal?: AbortSignal
  onProgress?: (fetched: number) => void
}

export const profileKey = (p: Profile) => `${p.site}:${p.username.toLowerCase()}`

export class ImportError extends Error {}

export function fetchGames(profile: Profile, opts: ImportOptions): Promise<Game[]> {
  return profile.site === 'lichess' ? fetchLichess(profile, opts) : fetchChessCom(profile, opts)
}

// ---------------------------------------------------------------- Lichess

interface LichessPlayer {
  user?: { name: string }
  rating?: number
  aiLevel?: number
}
interface LichessGame {
  id: string
  variant: string
  speed: string
  createdAt: number
  players: { white: LichessPlayer; black: LichessPlayer }
  winner?: 'white' | 'black'
  opening?: { name: string }
  moves?: string
  clocks?: number[]
  analysis?: LichessAnalysisEntry[]
  initialFen?: string
}

export function parseLichessGame(g: LichessGame, profile: Profile): Game | null {
  if (g.variant !== 'standard' || g.initialFen || !g.moves) return null
  const moves = g.moves.split(' ').filter(Boolean)
  if (moves.length < 12) return null
  const me = profile.username.toLowerCase()
  const whiteName = g.players.white.user?.name ?? (g.players.white.aiLevel ? `Stockfish level ${g.players.white.aiLevel}` : 'Anonymous')
  const blackName = g.players.black.user?.name ?? (g.players.black.aiLevel ? `Stockfish level ${g.players.black.aiLevel}` : 'Anonymous')
  const isWhite = whiteName.toLowerCase() === me
  if (!isWhite && blackName.toLowerCase() !== me) return null
  const mine = isWhite ? 'white' : 'black'
  const key = profileKey(profile)
  const speed = (g.speed === 'ultraBullet' ? 'bullet' : g.speed === 'correspondence' ? 'daily' : g.speed) as Speed
  return {
    id: `${key}/${g.id}`,
    profile: key,
    site: 'lichess',
    url: `https://lichess.org/${g.id}${isWhite ? '' : '/black'}`,
    white: whiteName,
    black: blackName,
    whiteElo: g.players.white.rating,
    blackElo: g.players.black.rating,
    userColor: isWhite ? 'w' : 'b',
    result: !g.winner ? 'draw' : g.winner === mine ? 'win' : 'loss',
    speed,
    date: g.createdAt,
    opening: openingFamily(g.opening?.name ?? 'Unknown'),
    moves,
    clocks: g.clocks?.map((c) => c / 100),
    lichessAnalysis: g.analysis,
    analyzed: false,
  }
}

async function fetchLichess(profile: Profile, opts: ImportOptions): Promise<Game[]> {
  const perf = opts.speeds
    .flatMap((s) => (s === 'bullet' ? ['ultraBullet', 'bullet'] : s === 'daily' ? ['correspondence'] : [s]))
    .join(',')
  const q = new URLSearchParams({
    max: String(opts.max),
    evals: 'true',
    opening: 'true',
    clocks: 'true',
    perfType: perf,
  })
  const res = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(profile.username)}?${q}`, {
    headers: { Accept: 'application/x-ndjson' },
    signal: opts.signal,
  })
  if (res.status === 404) throw new ImportError(`Lichess has no player called "${profile.username}".`)
  if (res.status === 429) throw new ImportError('Lichess is rate limiting this browser. Wait a minute and try again.')
  if (!res.ok || !res.body) throw new ImportError(`Lichess answered with an error (${res.status}).`)

  const games: Game[] = []
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  const take = (line: string) => {
    if (!line.trim()) return
    const g = parseLichessGame(JSON.parse(line) as LichessGame, profile)
    if (g) games.push(g)
    opts.onProgress?.(games.length)
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    const lines = buf.split('\n')
    buf = lines.pop() ?? ''
    lines.forEach(take)
  }
  take(buf)
  return games
}

// ---------------------------------------------------------------- Chess.com

interface ChessComPlayer {
  username: string
  rating?: number
  result: string
}
interface ChessComGame {
  url: string
  pgn?: string
  time_class: string
  rules: string
  end_time: number
  white: ChessComPlayer
  black: ChessComPlayer
  initial_setup?: string
}

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'])

function clockSeconds(s: string): number {
  return s.split(':').reduce((acc, part) => acc * 60 + parseFloat(part), 0)
}

export function parseChessComGame(g: ChessComGame, profile: Profile): Game | null {
  if (g.rules !== 'chess' || !g.pgn) return null
  if (g.initial_setup && g.initial_setup !== START_FEN) return null
  const me = profile.username.toLowerCase()
  const isWhite = g.white.username.toLowerCase() === me
  if (!isWhite && g.black.username.toLowerCase() !== me) return null

  let moves: string[]
  try {
    const chess = new Chess()
    chess.loadPgn(g.pgn)
    moves = chess.history()
  } catch {
    return null
  }
  if (moves.length < 12) return null

  const clocks = [...g.pgn.matchAll(/\[%clk ([\d:.]+)\]/g)].map((m) => clockSeconds(m[1]))
  const ecoUrl = /\[ECOUrl "[^"]*\/openings\/([^"]+)"\]/.exec(g.pgn)?.[1] ?? ''
  // "Italian-Game-Giuoco-Piano-4.c3" -> "Italian Game Giuoco Piano"
  const openingName = ecoUrl
    .split('-')
    .filter((w) => !/^\d/.test(w) && !/^\.\.\./.test(w))
    .join(' ')
    .replace(/\bOpening\b.*$/, 'Opening')
  const mine = isWhite ? g.white : g.black
  const key = profileKey(profile)
  const id = g.url.split('/').pop()
  const speed = (['bullet', 'blitz', 'rapid', 'daily'].includes(g.time_class) ? g.time_class : 'rapid') as Speed
  return {
    id: `${key}/${id}`,
    profile: key,
    site: 'chesscom',
    url: g.url,
    white: g.white.username,
    black: g.black.username,
    whiteElo: g.white.rating,
    blackElo: g.black.rating,
    userColor: isWhite ? 'w' : 'b',
    result: mine.result === 'win' ? 'win' : DRAWS.has(mine.result) ? 'draw' : 'loss',
    speed,
    date: g.end_time * 1000,
    opening: openingFamily(openingName || 'Unknown'),
    moves,
    clocks: clocks.length === moves.length ? clocks : undefined,
    analyzed: false,
  }
}

async function fetchChessCom(profile: Profile, opts: ImportOptions): Promise<Game[]> {
  const user = encodeURIComponent(profile.username.toLowerCase())
  const res = await fetch(`https://api.chess.com/pub/player/${user}/games/archives`, { signal: opts.signal })
  if (res.status === 404) throw new ImportError(`Chess.com has no player called "${profile.username}".`)
  if (!res.ok) throw new ImportError(`Chess.com answered with an error (${res.status}).`)
  const archives = ((await res.json()) as { archives: string[] }).archives ?? []

  const games: Game[] = []
  for (const url of archives.reverse()) {
    if (games.length >= opts.max) break
    const month = await fetch(url, { signal: opts.signal })
    if (!month.ok) continue
    const list = ((await month.json()) as { games: ChessComGame[] }).games ?? []
    for (const raw of list.reverse()) {
      if (games.length >= opts.max) break
      const g = parseChessComGame(raw, profile)
      if (g && opts.speeds.includes(g.speed)) games.push(g)
    }
    opts.onProgress?.(games.length)
  }
  return games
}
