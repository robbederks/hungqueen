import { openDB, type IDBPDatabase } from 'idb'
import type { Game, Progress, Puzzle } from '../types.ts'

// Everything lives in this browser's IndexedDB. No server, no account.
let dbp: Promise<IDBPDatabase> | null = null

function db() {
  dbp ??= openDB('hungqueen', 1, {
    upgrade(d) {
      d.createObjectStore('games', { keyPath: 'id' })
      d.createObjectStore('puzzles', { keyPath: 'id' })
      d.createObjectStore('progress', { keyPath: 'puzzleId' })
    },
  })
  return dbp
}

// All keys start with the profile key, so a profile is one key range.
const range = (profile: string) => IDBKeyRange.bound(profile + '/', profile + '/\uffff')

export async function loadProfile(profile: string) {
  const d = await db()
  const [games, puzzles, progress] = await Promise.all([
    d.getAll('games', range(profile)) as Promise<Game[]>,
    d.getAll('puzzles', range(profile)) as Promise<Puzzle[]>,
    d.getAll('progress', range(profile)) as Promise<Progress[]>,
  ])
  return { games, puzzles, progress }
}

export async function saveAnalyzedGame(game: Game, puzzles: Puzzle[]) {
  const d = await db()
  const tx = d.transaction(['games', 'puzzles'], 'readwrite')
  await Promise.all([tx.objectStore('games').put(game), ...puzzles.map((p) => tx.objectStore('puzzles').put(p)), tx.done])
}

export async function savePuzzle(p: Puzzle) {
  await (await db()).put('puzzles', p)
}

export async function saveProgress(p: Progress) {
  await (await db()).put('progress', p)
}

export async function deleteProfile(profile: string) {
  const d = await db()
  const tx = d.transaction(['games', 'puzzles', 'progress'], 'readwrite')
  await Promise.all([
    tx.objectStore('games').delete(range(profile)),
    tx.objectStore('puzzles').delete(range(profile)),
    tx.objectStore('progress').delete(range(profile)),
    tx.done,
  ])
}
