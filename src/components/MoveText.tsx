import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { parseMoves, type MoveLine, type MoveRef } from '../lib/explain/index.ts'
import { Board } from './Board.tsx'

/** Outer size of the pop-up: a 208px board (26px squares) plus its frame. */
const BOX = 222
/** Milliseconds: before the first move, between moves, and on the final position before starting over. */
const LEAD = 250
const STEP = 800
const HOLD = 2200

/**
 * A written line of moves. Hover, focus or tap anywhere on it and a small board plays the whole line,
 * one move at a time, marking the move it is on in the text.
 */
function Line({ line, orientation }: { line: MoveLine; orientation: 'w' | 'b' }) {
  const moves = useMemo(() => line.parts.filter((p): p is MoveRef => typeof p !== 'string'), [line])
  const el = useRef<HTMLSpanElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  /** The move on the board; -1 is the position before the line starts. */
  const [step, setStep] = useState(-1)
  /** Counts replays, so each one starts on a fresh board instead of sliding every piece back. */
  const [round, setRound] = useState(0)
  const closing = useRef(0)

  const open = () => {
    clearTimeout(closing.current)
    if (at) return
    const r = el.current!.getBoundingClientRect()
    const left = Math.max(8, Math.min(window.innerWidth - BOX - 8, r.left + r.width / 2 - BOX / 2))
    // Above the line when there is room, otherwise below it, so the text stays readable.
    const above = r.top - BOX - 8
    setStep(-1)
    setRound(0)
    setAt({ left, top: above >= 8 ? above : r.bottom + 8 })
  }
  const close = () => {
    clearTimeout(closing.current)
    setAt(null)
  }
  // A wrapped line has gaps between its rows: do not restart when the mouse crosses one.
  const closeSoon = () => {
    closing.current = window.setTimeout(close, 150)
  }
  useEffect(() => () => clearTimeout(closing.current), [])

  // Playback.
  const open_ = at !== null
  useEffect(() => {
    if (!open_) return
    const last = moves.length - 1
    // A single move is played once; a longer line starts over after a pause.
    if (step === last && last === 0) return
    const t = window.setTimeout(
      () => {
        if (step < last) return setStep(step + 1)
        setRound((n) => n + 1)
        setStep(-1)
      },
      step < 0 ? LEAD : step < last ? STEP : HOLD,
    )
    return () => clearTimeout(t)
  }, [open_, step, moves])

  // A tap elsewhere or any scrolling puts it away; a mouse just has to leave.
  useEffect(() => {
    if (!open_) return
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
  }, [open_])

  const current = step < 0 ? null : moves[step]

  return (
    <>
      <span
        ref={el}
        role="button"
        tabIndex={0}
        className={at ? 'mvline on' : 'mvline'}
        aria-label={`${moves.map((m) => m.san).join(' ')}: play on a board`}
        onPointerEnter={(e) => e.pointerType === 'mouse' && open()}
        onPointerLeave={(e) => e.pointerType === 'mouse' && closeSoon()}
        onFocus={open}
        onBlur={close}
        onClick={open}
      >
        {line.parts.map((part, i) =>
          typeof part === 'string' ? (
            part
          ) : (
            <span key={i} className={at && part === current ? 'mv on' : 'mv'}>
              {part.san}
            </span>
          ),
        )}
      </span>
      {at &&
        createPortal(
          <div className="peek" style={at} role="tooltip">
            <Board key={round} fen={current ? current.fen : moves[0].before} orientation={orientation} lastMove={current?.uci} />
          </div>,
          document.body,
        )}
    </>
  )
}

/** Explanation text in which every line of moves can be watched on a small board. */
export function MoveText({ text, orientation }: { text: string; orientation: 'w' | 'b' }) {
  const parts = useMemo(() => parseMoves(text), [text])
  return <>{parts.map((part, i) => (typeof part === 'string' ? part : <Line key={i} line={part} orientation={orientation} />))}</>
}
