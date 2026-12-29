import { Chess } from 'chess.js'
import { Chessground } from 'chessground'
import type { Api } from 'chessground/api'
import type { DrawShape } from 'chessground/draw'
import type { Key } from 'chessground/types'
import { useEffect, useMemo, useRef, useState } from 'react'
import 'chessground/assets/chessground.base.css'
import 'chessground/assets/chessground.brown.css'
import 'chessground/assets/chessground.cburnett.css'

export interface Arrow {
  from: string
  to?: string
  color: 'green' | 'red' | 'yellow' | 'blue'
  /** 0-1, green and red only. Fainter means a worse move, as with Lichess' engine arrows. */
  opacity?: number
}

// One brush per opacity step, so an arrow can be drawn at any strength.
const LEVELS = 10
const BRUSH_COLOR = { green: '#15781B', red: '#b3261e' }
const fadedBrushes = Object.fromEntries(
  (['green', 'red'] as const).flatMap((c) =>
    Array.from({ length: LEVELS }, (_, i) => {
      const key = `${c}${i + 1}`
      return [key, { key, color: BRUSH_COLOR[c], opacity: (i + 1) / LEVELS, lineWidth: 10 }]
    }),
  ),
)
const brushFor = (a: Arrow) =>
  a.opacity === undefined || (a.color !== 'green' && a.color !== 'red')
    ? a.color
    : `${a.color}${Math.max(1, Math.min(LEVELS, Math.round(a.opacity * LEVELS)))}`

interface Props {
  fen: string
  orientation: 'w' | 'b'
  /** Squares of the move that led here, highlighted on the board. */
  lastMove?: string
  /** Let the side to move play. */
  interactive?: boolean
  onMove?: (from: string, to: string) => void
  arrows?: Arrow[]
}

const side = (c: string) => (c === 'w' ? 'white' : 'black')

export function Board({ fen, orientation, lastMove, interactive = false, onMove, arrows }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const api = useRef<Api | null>(null)
  const onMoveRef = useRef(onMove)
  onMoveRef.current = onMove

  const [size, setSize] = useState(0)

  const position = useMemo(() => {
    const dests = new Map<Key, Key[]>()
    try {
      const chess = new Chess(fen)
      for (const m of chess.moves({ verbose: true })) {
        dests.set(m.from, [...(dests.get(m.from) ?? []), m.to])
      }
      return { turn: side(chess.turn()) as 'white' | 'black', dests, check: chess.inCheck() }
    } catch {
      // Not a playable position (the shared part of two lines can lack a king): just show it.
      return { turn: 'white' as const, dests, check: false }
    }
  }, [fen])

  useEffect(() => {
    api.current = Chessground(el.current!, {
      // Start on the position itself: otherwise every piece slides in from the starting position.
      fen,
      orientation: side(orientation) as 'white' | 'black',
      coordinates: true,
      coordinatesOnSquares: true,
      animation: { duration: 220 },
      highlight: { lastMove: true, check: true },
      premovable: { enabled: false },
      draggable: { showGhost: true },
      // Right-click (or right-drag) draws circles and arrows, like on Lichess; a left click clears them.
      drawable: { enabled: true, visible: true, brushes: fadedBrushes as never },
    })
    // Keep the board a whole number of pixels per square (fractional squares render blurry).
    const outer = el.current!.parentElement!
    const fit = () => setSize(Math.floor(outer.clientWidth / 8) * 8)
    const resize = new ResizeObserver(fit)
    resize.observe(outer)
    fit()
    // The page can shift under the board without resizing it (banners appearing, say), which leaves
    // Chessground's cached position stale and sends clicks to the wrong squares. Re-measure on every press.
    const remeasure = () => api.current?.state.dom.bounds.clear()
    outer.addEventListener('pointerdown', remeasure, true)
    outer.addEventListener('touchstart', remeasure, { capture: true, passive: true })
    return () => {
      resize.disconnect()
      outer.removeEventListener('pointerdown', remeasure, true)
      outer.removeEventListener('touchstart', remeasure, true)
      api.current?.destroy()
      api.current = null
    }
  }, [])

  // Chessground measures the board only once, so tell it when the size changes.
  useEffect(() => {
    if (size) api.current?.redrawAll()
  }, [size])

  useEffect(() => {
    api.current?.set({
      fen,
      orientation: side(orientation) as 'white' | 'black',
      turnColor: position.turn,
      check: position.check,
      lastMove: lastMove ? [lastMove.slice(0, 2) as Key, lastMove.slice(2, 4) as Key] : undefined,
      viewOnly: false,
      movable: {
        free: false,
        color: interactive ? position.turn : undefined,
        dests: interactive ? position.dests : new Map(),
        showDests: true,
        events: { after: (from, to) => onMoveRef.current?.(from, to) },
      },
    })
  }, [fen, orientation, lastMove, interactive, position])

  useEffect(() => {
    const shapes: DrawShape[] = (arrows ?? []).map((a) => ({ orig: a.from as Key, dest: a.to as Key | undefined, brush: brushFor(a) }))
    // A board that is not on screen has no size, and arrows drawn on it come out as nonsense.
    api.current?.setAutoShapes(size ? shapes : [])
  }, [arrows, fen, size])

  const px = size ? { width: size, height: size } : undefined

  return (
    <div className="board" data-fen={fen}>
      <div ref={el} className="board-inner" style={px} />
    </div>
  )
}
