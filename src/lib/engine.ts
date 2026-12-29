import type { EvalResult, Evaluator, Score } from '../types.ts'
import { UciEngine } from './uci.ts'

interface Request {
  fen: string
  nodes: number
  onProgress?: (score: Score) => void
  resolve: (r: EvalResult) => void
  reject: (e: Error) => void
}

const ENGINE_URL = `${import.meta.env.BASE_URL}engine/stockfish-19-lite-single.js`

/** A few single-threaded Stockfish workers. Single-threaded WASM needs no special HTTP headers, so any static host works. */
class EnginePool {
  private engines: UciEngine[] = []
  private starting = 0
  private queue: Request[] = []
  readonly size = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1))

  evaluate: Evaluator = (fen, nodes, priority = false, onProgress) =>
    new Promise<EvalResult>((resolve, reject) => {
      const req = { fen, nodes, onProgress, resolve, reject }
      if (priority) this.queue.unshift(req)
      else this.queue.push(req)
      this.pump()
    })

  /** Drop everything that has not started yet. */
  cancelPending() {
    for (const r of this.queue.splice(0)) r.reject(new DOMException('cancelled', 'AbortError'))
  }

  private pump() {
    for (const e of this.engines) {
      if (!this.queue.length) return
      if (!e.busy) this.run(e)
    }
    const wanted = Math.min(this.size, this.engines.length + this.starting + this.queue.length)
    while (this.engines.length + this.starting < wanted) this.spawn()
  }

  private run(engine: UciEngine) {
    const req = this.queue.shift()
    if (!req) return
    engine.evaluate(req.fen, req.nodes, req.onProgress).then(req.resolve, req.reject)
  }

  private spawn() {
    this.starting++
    const worker = new Worker(ENGINE_URL)
    const engine = new UciEngine((cmd) => worker.postMessage(cmd))
    worker.onmessage = (ev) => engine.onLine(String(ev.data))
    worker.onerror = () => engine.fail(new Error('The chess engine failed to load.'))
    engine.onIdle = () => this.pump()
    void engine.init().then(() => {
      this.starting--
      this.engines.push(engine)
      this.pump()
    })
  }
}

export const pool = new EnginePool()
