// Explain one position from the command line.
//   node scripts/explain-fen.ts "<fen>" <played-uci> <best-uci>
import { createRequire } from 'node:module'
import { explainPuzzle, plain } from '../src/lib/explain.ts'
import { UciEngine } from '../src/lib/uci.ts'
import type { Evaluator, Puzzle } from '../src/types.ts'

const [fen, played, best] = process.argv.slice(2)
const sf = createRequire(import.meta.url)('stockfish')('lite-single')
const engine = new UciEngine((cmd) => sf.processCommand(cmd))
sf.listener = (line: string) => engine.onLine(line)
await engine.init()
let chain: Promise<unknown> = Promise.resolve()
const evaluate: Evaluator = (f, nodes) => {
  const p = chain.then(() => engine.evaluate(f, nodes))
  chain = p.catch(() => {})
  return p
}
const puzzle = { fen, played, line: [best], userColor: fen.split(' ')[1], wpBest: 50, wpPlayed: 35 } as Puzzle
for (const line of (await explainPuzzle(puzzle, evaluate)).why) console.log(plain(line))
process.exit(0)
