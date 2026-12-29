# Hung Queen

Puzzles from your own chess blunders. Type a Lichess or Chess.com username, and the mistakes from your recent games become positions to solve: *what should you have played?*

Free, no account, no backend. Everything runs in the browser.

## What it does

- **Import** your latest games from the public Lichess or Chess.com API (no login).
- **Analyse** them. Games Lichess has already computer-analysed use that analysis; everything else (all Chess.com games) is analysed by Stockfish running as WebAssembly in your browser.
- **Train** on every mistake and blunder: find the move, with hint, solution and "my move" to compare with what you played. A different move that is just as good is accepted after a quick engine check.
- **Spaced repetition**: a miss comes back in ten minutes, clean solves return after 1, 3, 7, 16, 35 and 80 days.
- **Filter** by theme, time control, game phase, date, blunders only, and skip time scrambles.
- **Insights**: themes you keep missing, blunders by hour of day, dangerous and safe openings, which pieces you blunder with.

Games, puzzles and progress are stored in the browser's IndexedDB. Nothing is uploaded.

## Run it

```sh
npm install
npm run dev        # http://localhost:5173
```

```sh
npm run build      # static site in dist/, deployable to any static host
npm run preview
```

The engine is the single-threaded Stockfish build, so the site needs no special HTTP headers and works on GitHub Pages, Cloudflare Pages, Netlify and the like. The build uses relative URLs, so it can be served from a sub-path.

`node scripts/smoke.ts <lichess-username> [games]` runs the import and analysis pipeline from the command line.

## Layout

| Path | What |
| --- | --- |
| `src/lib/importers.ts` | Lichess and Chess.com game fetching and parsing |
| `src/lib/analyze.ts` | Finds mistakes in a game and builds puzzles |
| `src/lib/themes.ts` | Heuristic theme tags (hung piece, fork, missed mate, ...) |
| `src/lib/engine.ts`, `uci.ts` | Pool of Stockfish web workers |
| `src/lib/srs.ts` | Spaced-repetition schedule |
| `src/lib/store.ts`, `db.ts` | App state and IndexedDB storage |
| `src/views/` | Landing/player page, Train, Insights |
| `public/engine/` | Stockfish 19 lite (copied from the `stockfish` npm package) |

## Licence

Hung Queen bundles [Stockfish](https://stockfishchess.org) and [chessground](https://github.com/lichess-org/chessground), both GPL-3.0, so the app as a whole is distributed under GPL-3.0-or-later. Not affiliated with Lichess or Chess.com.
