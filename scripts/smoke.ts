// Smoke test for the import + analysis pipeline, outside the browser.
//   node scripts/smoke.ts <lichess-username> [games]
import { createRequire } from 'node:module'
import { analyzeGame } from '../src/lib/analyze.ts'
import { explainPuzzle, plain } from '../src/lib/explain/index.ts'
import { parseLichessGame } from '../src/lib/importers.ts'
import { UciEngine } from '../src/lib/uci.ts'
import type { Evaluator } from '../src/types.ts'

const require = createRequire(import.meta.url)
const username = process.argv[2] ?? 'thibault'
const max = Number(process.argv[3] ?? 4)

// The engine's loader replaces the global fetch under Node, so keep the real one.
const httpFetch = globalThis.fetch
const sf = require('stockfish')('lite-single')
const engine = new UciEngine((cmd) => sf.processCommand(cmd))
sf.listener = (line: string) => engine.onLine(line)
await engine.init()

// One engine, so queue the requests.
let chain: Promise<unknown> = Promise.resolve()
let evals = 0
const evaluate: Evaluator = (fen, nodes) => {
  const p = chain.then(() => engine.evaluate(fen, nodes))
  chain = p.catch(() => {})
  evals++
  return p
}

const res = await httpFetch(
  `https://lichess.org/api/games/user/${username}?max=${max}&evals=true&opening=true&clocks=true&perfType=blitz,rapid,classical`,
  { headers: { Accept: 'application/x-ndjson', 'User-Agent': 'hungqueen-smoke-test' } },
)
const lines = (await res.text()).split('\n').filter(Boolean)
console.log(`fetched ${lines.length} games (HTTP ${res.status})`)

for (const line of lines) {
  const game = parseLichessGame(JSON.parse(line), { site: 'lichess', username })
  if (!game) continue
  if (!game.lichessAnalysis && !process.argv.includes('--local')) continue
  evals = 0
  const t = Date.now()
  const r = await analyzeGame(game, evaluate)
  console.log(
    `\n${game.id} ${game.opening} [${r.by}] ${game.moves.length} plies, ${evals} evals, ${((Date.now() - t) / 1000).toFixed(1)}s`,
    JSON.stringify({ i: r.stats.inaccuracies, m: r.stats.mistakes, b: r.stats.blunders }),
  )
  for (const p of r.puzzles) {
    console.log(
      `  ply ${p.ply} ${p.severity} played ${p.playedSan} (${p.wpBest.toFixed(0)}% -> ${p.wpPlayed.toFixed(0)}%) best ${p.lineSan.join(' ')} [${p.themes.join(', ')}] ${p.phase}`,
    )
    console.log(`    ${p.fen}`)
    for (const line of (await explainPuzzle(p, evaluate)).why) console.log(`    > ${plain(line)}`)
  }
}
process.exit(0)
