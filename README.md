# FakeChess.com

A quiet, offline-friendly place to play chess against a local browser opponent.

## Run locally

```sh
npm install
npm run dev
```

For a production build, run `npm run build`. The finished site is written to
`dist/`.

Choose Easy, Medium, Hard, or Expert to set Stockfish's Skill Level to 1, 8, 15,
or 20. Play by clicking or dragging pieces, and use Undo to take back a full
turn. Chess rules run through `chess.js`; Stockfish 19 Lite runs as a
single-threaded WebAssembly worker and is bundled locally.

The Stockfish engine is distributed under GPLv3. Its license is in
[`public/stockfish/Copying.txt`](./public/stockfish/Copying.txt); its source is
available from [the Stockfish.js v19.0.2 release](https://github.com/nmrugg/stockfish.js/tree/v19.0.2).

The board uses the locally bundled SVG sprite in `public/chess-pieces.svg` and
system UI fonts, so piece art and typography do not require a network request.
Move, capture, check, castle, promotion, game-start, victory, and defeat cues
are synthesized with Web Audio; use the speaker button to mute or unmute them.

Select **Analysis** to start a second, independent Stockfish worker. It analyzes
the current FEN at depth 18 with MultiPV 3, displays White-relative evaluations,
candidate lines, the principal variation, and the suggested move, and highlights
that move on the board. The worker starts only when Analysis is enabled and is
stopped/repositioned when the game position or history preview changes. Hover
or focus a move in the history to inspect that position without changing the
live game.

Move labels use the change in Stockfish evaluation from the mover's perspective
(Brilliant at a gain of at least 3.0 pawns, Great at 1.5, Best at a loss of at
most 0.02, Excellent at 0.10, Good at 0.25, Inaccuracy at 0.50, Mistake at
1.00, otherwise Blunder). Accuracy is `100 × exp(-average evaluation loss / 3)`.
Labels and accuracy are shown only when the necessary before/after evaluations
are available; they are not generated from placeholder data.

In development, the browser console logs move validation, moves, renders, and
animation lifecycle events. Runtime assertions check for 64 squares and a
rendered piece count matching chess.js; detected board or piece corruption is
restored from the current game position.
