import { useSyncExternalStore } from 'react'
import type { Game, Profile, Progress, Puzzle, Speed } from '../types.ts'
import { analyzeGame } from './analyze.ts'
import * as db from './db.ts'
import { pool } from './engine.ts'
import { fetchGames, profileKey } from './importers.ts'
import { review } from './srs.ts'
import { track } from './track.ts'

export interface Job {
  phase: 'fetching' | 'analyzing' | 'done' | 'error'
  fetched: number
  total: number
  analyzed: number
  newPuzzles: number
  error?: string
}

export interface State {
  ready: boolean
  profile: Profile | null
  games: Game[]
  puzzles: Puzzle[]
  progress: Record<string, Progress>
  job: Job | null
}

export interface ImportSettings {
  max: number
  speeds: Speed[]
}

const PROFILE_KEY = 'hungqueen.profile'
const SETTINGS_KEY = 'hungqueen.import'

let state: State = { ready: false, profile: null, games: [], puzzles: [], progress: {}, job: null }
const listeners = new Set<() => void>()
let abort: AbortController | null = null

function set(patch: Partial<State>) {
  state = { ...state, ...patch }
  listeners.forEach((f) => f())
}

export function useStore(): State {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f)
      return () => listeners.delete(f)
    },
    () => state,
  )
}

export function loadImportSettings(): ImportSettings {
  try {
    return { max: 50, speeds: ['blitz', 'rapid', 'classical'], ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') }
  } catch {
    return { max: 50, speeds: ['blitz', 'rapid', 'classical'] }
  }
}

async function open(profile: Profile) {
  const data = await db.loadProfile(profileKey(profile))
  set({
    ready: true,
    profile,
    games: data.games.sort((a, b) => b.date - a.date),
    puzzles: data.puzzles.sort((a, b) => b.date - a.date),
    progress: Object.fromEntries(data.progress.map((p) => [p.puzzleId, p])),
  })
}

export async function init() {
  try {
    const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? 'null') as Profile | null
    if (saved?.username) {
      track('open', saved)
      return await open(saved)
    }
  } catch {
    // fall through to the empty state
  }
  set({ ready: true })
}

export function stopImport() {
  abort?.abort()
  abort = null
  pool.cancelPending()
}

/** Fetch recent games for a player and turn the mistakes into puzzles. Safe to call again: known games are skipped. */
export async function startImport(profile: Profile, settings: ImportSettings) {
  stopImport()
  const ctl = (abort = new AbortController())
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile))
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  track('import', profile, { games_requested: settings.max, speeds: settings.speeds.join(',') })

  const job: Job = { phase: 'fetching', fetched: 0, total: 0, analyzed: 0, newPuzzles: 0 }
  const report = (patch: Partial<Job>) => {
    if (abort !== ctl) return
    Object.assign(job, patch)
    set({ job: { ...job } })
  }

  try {
    if (!state.profile || profileKey(state.profile) !== profileKey(profile)) {
      set({ games: [], puzzles: [], progress: {}, job: { ...job } })
      await open(profile)
    }
    report({})
    const fetched = await fetchGames(profile, {
      ...settings,
      signal: ctl.signal,
      onProgress: (n) => report({ fetched: n }),
    })
    const known = new Set(state.games.filter((g) => g.analyzed).map((g) => g.id))
    const todo = fetched.filter((g) => !known.has(g.id))
    report({ phase: 'analyzing', fetched: fetched.length, total: todo.length })

    // Two games at a time keeps every engine busy without flooding the queue.
    let next = 0
    const worker = async () => {
      while (next < todo.length && !ctl.signal.aborted) {
        const game = todo[next++]
        const r = await analyzeGame(game, pool.evaluate, ctl.signal)
        const done: Game = { ...game, analyzed: true, analyzedBy: r.by, stats: r.stats, lichessAnalysis: undefined }
        await db.saveAnalyzedGame(done, r.puzzles)
        if (ctl.signal.aborted) return
        set({
          games: [...state.games.filter((g) => g.id !== done.id), done].sort((a, b) => b.date - a.date),
          puzzles: [...state.puzzles.filter((p) => p.gameId !== done.id), ...r.puzzles].sort((a, b) => b.date - a.date),
        })
        report({ analyzed: job.analyzed + 1, newPuzzles: job.newPuzzles + r.puzzles.length })
      }
    }
    await Promise.all([worker(), worker()])
    report({ phase: 'done' })
    if (abort === ctl) track('import_done', profile, { games: todo.length, puzzles: job.newPuzzles })
  } catch (e) {
    if (ctl.signal.aborted) {
      if (abort === null) set({ job: null })
      return
    }
    const offline = e instanceof TypeError
    // A first import that fails (typo in the username, say) goes back to the start screen.
    if (!state.games.length) {
      localStorage.removeItem(PROFILE_KEY)
      set({ profile: null })
    }
    report({
      phase: 'error',
      error: offline
        ? `Could not reach ${profile.site === 'lichess' ? 'Lichess' : 'Chess.com'}. Check your connection (or an ad blocker) and try again.`
        : e instanceof Error
          ? e.message
          : String(e),
    })
  }
}

export function recordResult(puzzle: Puzzle, ok: boolean) {
  const p = review(state.progress[puzzle.id], puzzle, ok)
  set({ progress: { ...state.progress, [puzzle.id]: p } })
  void db.saveProgress(p)
  if (state.profile) track('puzzle', state.profile, { clean: ok, theme: puzzle.themes[0] ?? '', severity: puzzle.severity })
}

/** The review looks at a puzzle more closely than the import did, so it may know better what the puzzle is about. */
export function relabel(puzzle: Puzzle, themes: Puzzle['themes']) {
  if (themes.join() === puzzle.themes.join() || !state.puzzles.includes(puzzle)) return
  const fixed = { ...puzzle, themes }
  set({ puzzles: state.puzzles.map((p) => (p === puzzle ? fixed : p)) })
  void db.savePuzzle(fixed)
}

export async function forgetProfile() {
  stopImport()
  if (state.profile) await db.deleteProfile(profileKey(state.profile))
  localStorage.removeItem(PROFILE_KEY)
  set({ profile: null, games: [], puzzles: [], progress: {}, job: null })
}

export function switchProfile() {
  stopImport()
  localStorage.removeItem(PROFILE_KEY)
  set({ profile: null, games: [], puzzles: [], progress: {}, job: null })
}
