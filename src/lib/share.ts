import { Chess } from 'chess.js'
import { useSyncExternalStore } from 'react'
import type { Puzzle } from '../types.ts'
import { playUci } from './chessutil.ts'

// A puzzle link carries the whole puzzle in the address, so it opens for anyone, with or without
// their own games, and can be read without the site (it is JSON in URL-safe base64).

export interface Shared {
  p: Puzzle
  /** The feedback that was on screen when the link was copied. */
  said?: string
}

const PREFIX = 'puzzle/'

export function encodeShared(s: Shared): string {
  const bytes = new TextEncoder().encode(JSON.stringify(s))
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}

/** The puzzle in a link, or null if the link is damaged or does not describe a playable puzzle. */
export function decodeShared(code: string): Shared | null {
  try {
    const bytes = Uint8Array.from(atob(code.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
    const s = JSON.parse(new TextDecoder().decode(bytes)) as Shared
    const p = s.p
    if (!Array.isArray(p.line) || !p.line.length || !Array.isArray(p.themes)) return null
    if (p.userColor !== 'w' && p.userColor !== 'b') return null
    if (typeof p.wpBest !== 'number' || typeof p.wpPlayed !== 'number') return null
    // Every move in it has to be legal, or the player would get stuck.
    const line = new Chess(p.fen)
    if (line.turn() !== p.userColor) return null
    for (const uci of p.line) if (!playUci(line, uci)) return null
    if (!playUci(new Chess(p.fen), p.played)) return null
    // A link is someone else's text: only let it point at the two sites games come from.
    if (!/^https:\/\/(lichess\.org|www\.chess\.com)\//.test(p.url)) p.url = ''
    return { p, said: typeof s.said === 'string' ? s.said : undefined }
  } catch {
    return null
  }
}

export const sharedUrl = (s: Shared) => `${location.origin}${location.pathname}#/${PREFIX}${encodeShared(s)}`

/** The code of the puzzle link in a location hash, if it is one. */
export function sharedCode(hash: string): string | null {
  const h = hash.replace(/^#\/?/, '')
  return h.startsWith(PREFIX) ? h.slice(PREFIX.length) : null
}

// ---- the puzzle on screen, for the "copy link" in the footer

let onScreen: Shared | null = null
const listeners = new Set<() => void>()

export function setOnScreen(s: Shared | null) {
  onScreen = s
  listeners.forEach((f) => f())
}

export const useOnScreen = () =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f)
      return () => listeners.delete(f)
    },
    () => onScreen,
  )
