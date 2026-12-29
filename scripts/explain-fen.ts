// Explain one position from the command line: a copied puzzle link, or a position and two moves.
//   node scripts/explain-fen.ts "https://hungqueen.com/#/puzzle/…"
//   node scripts/explain-fen.ts "<fen>" <played-uci> <best-uci> [win% best] [win% played]
import { createRequire } from 'node:module'
import { explainPuzzle, plain } from '../src/lib/explain/index.ts'
import { decodeShared, sharedCode } from '../src/lib/share.ts'
import { UciEngine } from '../src/lib/uci.ts'
import type { Evaluator, Puzzle } from '../src/types.ts'

const [first, played, best, wpBest, wpPlayed] = process.argv.slice(2)
const code = first.includes('#') ? sharedCode(first.slice(first.indexOf('#'))) : null
const puzzle = code
  ? decodeShared(code)?.p
  : ({ fen: first, played, line: [best], userColor: first.split(' ')[1], wpBest: Number(wpBest ?? 50), wpPlayed: Number(wpPlayed ?? 35), themes: [] } as unknown as Puzzle)
if (!puzzle) throw new Error('That link does not hold a puzzle.')

const sf = createRequire(import.meta.url)('stockfish')('lite-single')
const engine = new UciEngine((cmd) => sf.processCommand(cmd))
sf.listener = (line: string) => engine.onLine(line)
await engine.init()
let chain: Promise<unknown> = Promise.resolve()
let searches = 0
const evaluate: Evaluator = (f, nodes) => {
  searches++
  const p = chain.then(() => engine.evaluate(f, nodes))
  chain = p.catch(() => {})
  return p
}
const started = Date.now()
const result = await explainPuzzle(puzzle, evaluate)
for (const line of result.why) console.log(`${plain(line)}\n`)
console.log(`[${result.themes.join(', ')}] ${searches} searches, ${((Date.now() - started) / 1000).toFixed(1)}s on one core`)
process.exit(0)
