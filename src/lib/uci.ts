import type { EvalResult, Score } from '../types.ts'

interface Job {
  fen: string
  nodes: number
  onProgress?: (score: Score) => void
  resolve: (r: EvalResult) => void
  reject: (e: Error) => void
}

/** Drives one UCI engine, one search at a time. Transport-agnostic: give it a way to send lines and feed it the replies. */
export class UciEngine {
  private send: (cmd: string) => void
  private job: Job | null = null
  private score: Score = { cp: 0 }
  private pv: string[] = []
  private readyWaiters: (() => void)[] = []
  onIdle: (() => void) | null = null

  constructor(send: (cmd: string) => void) {
    this.send = send
  }

  get busy() {
    return this.job !== null
  }

  init(): Promise<void> {
    return new Promise((resolve) => {
      this.readyWaiters.push(resolve)
      this.send('uci')
      this.send('setoption name Hash value 16')
      this.send('isready')
    })
  }

  evaluate(fen: string, nodes: number, onProgress?: (score: Score) => void): Promise<EvalResult> {
    return new Promise((resolve, reject) => {
      if (this.job) return reject(new Error('engine is busy'))
      this.job = { fen, nodes, onProgress, resolve, reject }
      this.score = { cp: 0 }
      this.pv = []
      this.send(`position fen ${fen}`)
      this.send(`go nodes ${nodes}`)
    })
  }

  fail(err: Error) {
    this.job?.reject(err)
    this.job = null
  }

  onLine(line: string) {
    if (line === 'readyok') {
      this.readyWaiters.splice(0).forEach((f) => f())
      return
    }
    if (!this.job) return
    if (line.startsWith('info ') && line.includes(' pv ') && !line.includes('bound')) {
      const m = / score (cp|mate) (-?\d+)/.exec(line)
      if (m) {
        this.score = m[1] === 'cp' ? { cp: Number(m[2]) } : { mate: Number(m[2]) }
        this.pv = line.slice(line.indexOf(' pv ') + 4).trim().split(/\s+/)
        this.job.onProgress?.(this.score)
      }
    } else if (line.startsWith('bestmove')) {
      const job = this.job
      this.job = null
      const best = line.split(/\s+/)[1]
      if (!this.pv.length && best && best !== '(none)') this.pv = [best]
      job.resolve({ score: this.score, pv: this.pv })
      this.onIdle?.()
    }
  }
}
