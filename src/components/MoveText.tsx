import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { parseMoves, type MoveRef } from '../lib/explain.ts'
import { Board } from './Board.tsx'

/** Outer size of the pop-up: a 208px board (26px squares) plus its frame. */
const BOX = 222

/** The pop-up board: it opens on the position before the move, then plays it, so only that piece moves. */
function Peek({ move, orientation, at }: { move: MoveRef; orientation: 'w' | 'b'; at: { left: number; top: number } }) {
  const [played, setPlayed] = useState(false)
  useEffect(() => {
    const t = window.setTimeout(() => setPlayed(true), 120)
    return () => clearTimeout(t)
  }, [])
  return (
    <div className="peek" style={at} role="tooltip">
      <Board fen={played ? move.fen : move.before} orientation={orientation} lastMove={played ? move.uci : undefined} />
    </div>
  )
}

/** A written move. Hover, focus or tap it to see the position after it on a small board. */
function Mv({ move, orientation }: { move: MoveRef; orientation: 'w' | 'b' }) {
  const el = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)

  const open = () => {
    const r = el.current!.getBoundingClientRect()
    const left = Math.max(8, Math.min(window.innerWidth - BOX - 8, r.left + r.width / 2 - BOX / 2))
    // Above the move when there is room, otherwise below it.
    const above = r.top - BOX - 8
    setAt({ left, top: above >= 8 ? above : r.bottom + 8 })
  }
  const close = () => setAt(null)

  // A tap elsewhere or any scrolling puts it away; a mouse just has to leave.
  useEffect(() => {
    if (!at) return
    const away = (e: Event) => {
      if (!el.current?.contains(e.target as Node)) close()
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('pointerdown', away)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', away)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('keydown', key)
    }
  }, [at])

  return (
    <>
      <button
        ref={el}
        type="button"
        className={at ? 'mv on' : 'mv'}
        aria-label={`${move.san}: show the position`}
        onPointerEnter={(e) => e.pointerType === 'mouse' && open()}
        onPointerLeave={(e) => e.pointerType === 'mouse' && close()}
        onFocus={open}
        onBlur={close}
        onClick={() => !at && open()}
      >
        {move.san}
      </button>
      {at && createPortal(<Peek move={move} orientation={orientation} at={at} />, document.body)}
    </>
  )
}

/** Explanation text in which every move can be looked at on a small board. */
export function MoveText({ text, orientation }: { text: string; orientation: 'w' | 'b' }) {
  return <>{parseMoves(text).map((part, i) => (typeof part === 'string' ? part : <Mv key={i} move={part} orientation={orientation} />))}</>
}
