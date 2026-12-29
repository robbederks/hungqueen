<p align="center">
  <a href="https://hungqueen.com"><img src="public/og.png" alt="Hung Queen: You hung it. Now find the move." width="720"></a>
</p>

<h1 align="center">Hung Queen</h1>

<p align="center">
  <b>Chess puzzles from your own blunders.</b><br>
  Type a Lichess or Chess.com username, and the mistakes from your recent games become positions to solve.
</p>

<p align="center">
  <a href="https://hungqueen.com"><b>hungqueen.com</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/robbederks/hungqueen/actions/workflows/deploy.yml"><img src="https://github.com/robbederks/hungqueen/actions/workflows/deploy.yml/badge.svg" alt="Deploy status" align="center"></a>
  &nbsp;·&nbsp;
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-GPL--3.0--or--later-blue" alt="Licence: GPL-3.0-or-later" align="center"></a>
</p>

Free, no account, no backend. Everything runs in your browser, including Stockfish.

## What it does

- **Import** your latest games from the public Lichess or Chess.com API (no login).
- **Analyse** them. Games Lichess has already computer-analysed use that analysis; everything else (all Chess.com games) is analysed by Stockfish running as WebAssembly in your browser.
- **Train** on every mistake and blunder: find the move, with hint, solution and "my move" to compare with what you played. A different move that is just as good is accepted after a quick engine check.
- **Understand** the answer. After each puzzle you get a short rule-based explanation of why the best move was better (no AI), and both lines played out on two boards side by side with an eval graph.
- **Spaced repetition**: a miss comes back in ten minutes, clean solves return after 1, 3, 7, 16, 35 and 80 days.
- **Filter** by theme, time control, game phase, date, blunders only, and skip time scrambles.
- **Insights**: themes you keep missing, blunders by hour of day, dangerous and safe openings, which pieces you blunder with.
- **Board extras**: eval bar, captured material and points, coordinates on every square, and right-click arrows as on Lichess.

Games, puzzles and progress are stored in the browser's IndexedDB; your games are never uploaded. The hosted site at hungqueen.com uses PostHog for usage analytics (page views, clicks, imports and puzzle results, tied to the chess username) and Cloudflare Web Analytics for page views. A copy you run yourself reports nothing.

<p align="center">
  <img src="docs/review.png" alt="After a puzzle: your move and the best move played out on two boards" width="820">
</p>

## Run it

```sh
npm install
npm run dev        # http://localhost:5173
```

```sh
npm run build      # static site in dist/, deployable to any static host
npm run preview
```

The engine is the single-threaded Stockfish build, so the site needs no special HTTP headers and works on any static host. The build uses relative URLs, so it can be served from a sub-path.

Every push to `master` is built and deployed to Cloudflare Pages by [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).

Two command-line helpers (Node runs the TypeScript directly):

```sh
node scripts/smoke.ts <lichess-username> [games]            # import + analysis pipeline
node scripts/explain-fen.ts "<fen>" <played-uci> <best-uci>  # the explanation for one position (or pass a copied puzzle link)
```

## Layout

| Path | What |
| --- | --- |
| `src/lib/importers.ts` | Lichess and Chess.com game fetching and parsing |
| `src/lib/analyze.ts` | Finds mistakes in a game and builds puzzles |
| `src/lib/themes.ts` | Heuristic theme tags (hung piece, fork, missed mate, ...) |
| `src/lib/explain/` | Rule-based "why was that better" explanations: engine lines in, small detectors (threats, forks, pins, trapped pieces, material count) out |
| `src/lib/engine.ts`, `uci.ts` | Pool of Stockfish web workers |
| `src/lib/srs.ts` | Spaced-repetition schedule |
| `src/lib/store.ts`, `db.ts` | App state and IndexedDB storage |
| `src/views/` | Landing/player page, Train, Insights |
| `public/engine/` | Stockfish 19 lite (copied from the `stockfish` npm package) |

## Licence

Hung Queen bundles [Stockfish](https://stockfishchess.org) and [chessground](https://github.com/lichess-org/chessground), both GPL-3.0, so the app as a whole is distributed under [GPL-3.0-or-later](LICENSE). Not affiliated with Lichess or Chess.com.
