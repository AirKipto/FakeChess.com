import { Chess } from "chess.js";
import { StockfishClient } from "./stockfish-client.js";
import { AnalysisClient, formatEvaluation } from "./analysis-client.js";
import { SoundEffects } from "./sound-effects.js";
import "./redesign.css";

const files = "abcdefgh";
const pieceNames = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };
const levels = [
  { label: "Easy", skill: 1 },
  { label: "Medium", skill: 8 },
  { label: "Hard", skill: 15 },
  { label: "Expert", skill: 20 },
];
const game = new Chess();
const soundEffects = new SoundEffects();
const squareElements = new Map();
const debugBoard = import.meta.env.DEV;

let selectedSquare = null;
let legalTargets = [];
let orientation = "w";
let botThinking = false;
let gameToken = 0;
let draggedFrom = null;
let pendingVisualMove = null;
let gameStarted = false;
let analysisMode = false;
let previewGame = null;
let previewPly = null;
let analysisTimer = null;
let analysisDisplayContext = null;
let suggestedMove = null;
const evaluationByFen = new Map();
const completedEvaluationByFen = new Map();
const pendingMoveEvaluations = new Map();
const moveClassifications = new Map();

function logBoard(event, details = {}) {
  if (debugBoard) console.debug(`[chessboard] ${event}`, details);
}

function createPieceElement(piece = null, className = "piece") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add(...className.split(/\s+/).filter(Boolean));
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("aria-hidden", "true");
  if (!piece) svg.classList.add("piece-hidden");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  svg.append(use);
  if (piece) updatePieceElement(svg, piece);
  return svg;
}

function updatePieceElement(element, piece) {
  element.classList.remove("piece-hidden", "white-piece", "black-piece");
  element.classList.add("has-piece", piece.color === "w" ? "white-piece" : "black-piece");
  element.dataset.color = piece.color;
  element.dataset.type = piece.type;
  element.querySelector("use").setAttribute(
    "href",
    `${import.meta.env.BASE_URL}chess-pieces.svg#${piece.color}-${pieceNames[piece.type]}`,
  );
}

function gridPosition(square) {
  const file = files.indexOf(square[0]);
  const rank = Number(square[1]) - 1;
  return orientation === "w"
    ? { column: file, row: 7 - rank }
    : { column: 7 - file, row: rank };
}

function moveVector(from, to) {
  const source = gridPosition(from);
  const destination = gridPosition(to);
  return {
    x: (source.column - destination.column) * 12.5,
    y: (source.row - destination.row) * 12.5,
  };
}

function animatePieceFrom(piece, from, to) {
  const vector = moveVector(from, to);
  piece.style.setProperty("--move-x", `${vector.x}cqi`);
  piece.style.setProperty("--move-y", `${vector.y}cqi`);
  piece.classList.add("piece-entering");
  logBoard("animation start", { from, to });
  piece.addEventListener("animationend", () => {
    if (!piece.isConnected) return;
    piece.classList.remove("piece-entering");
    piece.style.removeProperty("--move-x");
    piece.style.removeProperty("--move-y");
    logBoard("animation end", { from, to });
  }, { once: true });
}

document.querySelector("#app").innerHTML = `
  <main class="site-shell">
    <header class="topbar">
      <a class="brand" href="#" aria-label="FakeChess home">
        <span class="brand-mark" aria-hidden="true">♞</span>
        <span>fake<span class="brand-light">chess</span></span>
      </a>
      <div class="topbar-note"><span class="online-dot"></span> PLAY LOCALLY · NO ACCOUNT NEEDED</div>
      <div class="header-actions">
        <button class="icon-button" id="flip-board" aria-label="Flip board" title="Flip board">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h13l-3-3m3 3-3 3M17 17H4l3 3m-3-3 3-3"/></svg>
        </button>
        <button class="analysis-toggle" id="analysis-toggle" aria-pressed="false" aria-expanded="false" aria-controls="analysis-panel">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19V5m0 14h16M8 16v-4m4 4V8m4 8V5m4 11V9"/></svg>
          Analysis
        </button>
        <button class="icon-button sound-toggle" id="sound-toggle" aria-label="Mute sounds" aria-pressed="false" title="Mute sounds">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h4l5 4V6l-5 4H4Z"/><path class="sound-wave" d="M16 9a5 5 0 0 1 0 6m2-9a9 9 0 0 1 0 12"/><path class="sound-mute-mark" d="m16 9 5 6m0-6-5 6"/></svg>
        </button>
      </div>
    </header>

    <section class="page-heading">
      <div>
        <p class="eyebrow">YOUR BOARD, YOUR PACE</p>
        <h1>A quiet game of chess.</h1>
      </div>
      <p class="heading-copy">Take a seat. Find a move.<br />Your opponent is already here.</p>
    </section>

    <section class="game-layout" aria-label="Chess game">
      <div class="board-column">
        <div class="player-card opponent-card">
          <div class="avatar bot-avatar" aria-hidden="true">♞</div>
          <div class="player-info">
            <div class="player-name">The Bot <span class="you-badge">COMPUTER</span></div>
            <div class="player-caption" id="bot-caption">Stockfish · Medium</div>
          </div>
          <div class="player-rating" id="bot-rating">Skill 8</div>
        </div>

        <div class="board-wrap">
          <div class="rank-labels" id="rank-labels" aria-hidden="true"></div>
          <div class="chessboard" id="board" role="grid" aria-label="Chessboard"></div>
          <div class="file-labels" id="file-labels" aria-hidden="true"></div>
          <div class="evaluation-bar" id="evaluation-bar" hidden role="img" aria-label="Stockfish evaluation bar">
            <span class="evaluation-side-label">BLACK</span>
            <div class="evaluation-track"><div class="evaluation-white-fill" id="evaluation-white-fill"></div></div>
            <span class="evaluation-side-label">WHITE</span>
          </div>
        </div>

        <div class="player-card human-card">
          <div class="avatar human-avatar" aria-hidden="true">♙</div>
          <div class="player-info">
            <div class="player-name">You <span class="you-badge">WHITE</span></div>
            <div class="player-caption" id="player-caption">Ready when you are</div>
          </div>
          <div class="clock">∞ <span>untimed</span></div>
        </div>
      </div>

      <aside class="game-panel">
        <div class="panel-top">
          <div>
            <p class="eyebrow">NEW GAME</p>
            <h2>Choose your opponent</h2>
          </div>
          <span class="panel-spark" aria-hidden="true">✳</span>
        </div>

        <label class="field-label" for="level-select">BOT STRENGTH</label>
        <div class="select-wrap">
          <select id="level-select" aria-label="Bot strength">
            ${levels.map(({ label, skill }) => `<option value="${skill}" ${skill === 8 ? "selected" : ""}>${label} · Skill ${skill}</option>`).join("")}
          </select>
          <span aria-hidden="true">⌄</span>
        </div>
        <p class="level-note">Approximate difficulty · no two games quite alike</p>

        <div class="divider"></div>
        <div class="status-row">
          <span class="status-indicator" id="status-indicator"></span>
          <div>
            <div class="status-title" id="status-title">Your move</div>
            <div class="status-subtitle" id="status-subtitle">Play as White</div>
          </div>
          <span class="turn-icon" id="turn-icon" aria-hidden="true">♔</span>
        </div>

        <div class="move-section">
          <div class="section-heading">
            <span>MOVE HISTORY</span><span id="move-count">0 MOVES</span>
          </div>
          <div class="move-list" id="move-list" aria-live="polite">
            <div class="empty-history">
              <span class="history-knight">♘</span>
              <span>Your moves will appear here</span>
            </div>
          </div>
        </div>

        <section class="analysis-panel" id="analysis-panel" hidden aria-live="polite">
          <div class="analysis-panel-heading">
            <div>
              <p class="eyebrow">STOCKFISH 19 · ANALYSIS</p>
              <h2>Position review</h2>
            </div>
            <span class="analysis-state" id="analysis-engine-state">Ready</span>
          </div>
          <div class="analysis-overview">
            <div class="analysis-evaluation">
              <span class="analysis-label">EVALUATION</span>
              <strong id="analysis-evaluation">—</strong>
            </div>
            <div class="analysis-best">
              <span class="analysis-label">BEST MOVE</span>
              <strong id="analysis-best-move">—</strong>
            </div>
          </div>
          <div class="analysis-section">
            <div class="analysis-section-title">TOP LINES <span>MULTIPV 3</span></div>
            <div class="analysis-candidates" id="analysis-candidates">
              <p class="analysis-placeholder">Enable analysis to evaluate this position.</p>
            </div>
          </div>
          <div class="analysis-metrics">
            <div><span class="analysis-label">DEPTH</span><strong id="analysis-depth">—</strong></div>
            <div><span class="analysis-label">NODES</span><strong id="analysis-nodes">—</strong></div>
          </div>
          <div class="analysis-section pv-section">
            <div class="analysis-section-title">PRINCIPAL VARIATION</div>
            <p class="analysis-pv" id="analysis-pv">—</p>
          </div>
          <div class="analysis-position-status" id="analysis-position-status">Position status: —</div>
          <div class="analysis-accuracy">
            <div><span>Player accuracy</span><strong id="player-accuracy">—</strong></div>
            <div><span>AI accuracy</span><strong id="ai-accuracy">—</strong></div>
          </div>
        </section>

        <div class="action-row">
          <button class="secondary-button" id="undo-button" disabled>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-2"/></svg>
            Undo
          </button>
          <button class="primary-button" id="new-game-button">
            New game <span aria-hidden="true">↗</span>
          </button>
        </div>
        <p class="offline-note"><span>✦</span> All play stays on this device. No internet required.</p>
      </aside>
    </section>

    <footer class="footer"><span>MADE FOR THE LOVE OF THE GAME</span><span>♟ &nbsp; TAKE YOUR TIME</span></footer>
  </main>
  <div class="promotion-backdrop" id="promotion-dialog" hidden>
    <div class="promotion-card" role="dialog" aria-modal="true" aria-labelledby="promotion-title">
      <p class="eyebrow">A PAWN HAS REACHED THE END</p>
      <h2 id="promotion-title">Choose your promotion</h2>
      <div class="promotion-options" id="promotion-options"></div>
    </div>
  </div>
  <div class="toast" id="toast" role="status" aria-live="polite"></div>
`;

const boardElement = document.querySelector("#board");
const moveList = document.querySelector("#move-list");
const undoButton = document.querySelector("#undo-button");
const toast = document.querySelector("#toast");
const analysisPanel = document.querySelector("#analysis-panel");
const analysisToggle = document.querySelector("#analysis-toggle");
const evaluationBar = document.querySelector("#evaluation-bar");
const evaluationWhiteFill = document.querySelector("#evaluation-white-fill");
let analysisClient = null;
let toastTimeout;

function createSquare(square) {
  const cell = document.createElement("button");
  cell.type = "button";
  cell.className = `square ${squareColor(square)}`;
  cell.dataset.square = square;
  cell.setAttribute("role", "gridcell");

  const marker = document.createElement("span");
  marker.className = "move-marker";
  marker.hidden = true;
  marker.setAttribute("aria-hidden", "true");
  const rankLabel = document.createElement("span");
  rankLabel.className = "square-coordinate rank-coordinate";
  rankLabel.hidden = true;
  const fileLabel = document.createElement("span");
  fileLabel.className = "square-coordinate file-coordinate";
  fileLabel.hidden = true;
  const pieceElement = createPieceElement();
  cell.append(marker, rankLabel, fileLabel, pieceElement);

  cell.addEventListener("click", () => onSquareClick(square));
  cell.addEventListener("dragover", (event) => event.preventDefault());
  cell.addEventListener("drop", (event) => {
    event.preventDefault();
    if (draggedFrom) handleMoveIntent(draggedFrom, square);
    draggedFrom = null;
  });
  cell.addEventListener("dragstart", (event) => {
    const piece = game.get(square);
    if (previewGame || !piece || piece.color !== game.turn() || game.isGameOver() || botThinking) {
      event.preventDefault();
      return;
    }
    draggedFrom = square;
    event.dataTransfer.effectAllowed = "move";
  });

  const record = { cell, marker, rankLabel, fileLabel, pieceElement };
  squareElements.set(square, record);
  return record;
}

function squareColor(square) {
  const file = files.indexOf(square[0]);
  const rank = Number(square[1]) - 1;
  return (rank + file) % 2 === 1 ? "light-square" : "dark-square";
}

function initializeBoard() {
  for (let rank = 0; rank < 8; rank += 1) {
    for (let file = 0; file < 8; file += 1) {
      const square = `${files[file]}${rank + 1}`;
      boardElement.append(createSquare(square).cell);
    }
  }
}

function ensureBoardStructure() {
  const cells = [...boardElement.children];
  const uniqueSquares = new Set(cells.map((cell) => cell.dataset.square));
  const intact = cells.length === 64
    && uniqueSquares.size === 64
    && squareElements.size === 64
    && cells.every((cell) => cell.classList.contains("square")
      && squareElements.get(cell.dataset.square)?.cell === cell);
  console.assert(intact, "Chessboard structure must contain exactly 64 mapped squares.", {
    actual: cells.length,
    mapped: squareElements.size,
  });
  if (intact) return;

  console.error("[chessboard] Corrupt square structure detected; restoring all 64 squares.");
  boardElement.replaceChildren();
  squareElements.clear();
  initializeBoard();
}

function animateCapturedPiece(record, piece) {
  const capturedElement = record.pieceElement.cloneNode(true);
  updatePieceElement(capturedElement, piece);
  capturedElement.classList.remove("has-piece");
  capturedElement.classList.add("captured-piece");
  record.cell.append(capturedElement);
  logBoard("capture animation start", { square: record.cell.dataset.square, piece });
  capturedElement.addEventListener("animationend", () => {
    if (capturedElement.parentElement === record.cell && capturedElement.classList.contains("captured-piece")) {
      capturedElement.remove();
    }
    logBoard("capture animation end", { square: record.cell.dataset.square, piece });
  }, { once: true });
}

function animateMoveVisual(from, to, position) {
  const source = squareElements.get(from);
  const destination = squareElements.get(to);
  const piece = position.get(to);
  if (!source || !destination || !piece) return;

  source.pieceElement.classList.add("piece-hidden");
  source.pieceElement.classList.remove("has-piece", "white-piece", "black-piece");
  updatePieceElement(destination.pieceElement, piece);
  animatePieceFrom(destination.pieceElement, from, to);
}

function renderPieces(visualMove, position = game) {
  if (visualMove) {
    if (visualMove.capturedPiece && visualMove.capturedSquare) {
      const capturedSquare = squareElements.get(visualMove.capturedSquare);
      if (capturedSquare) animateCapturedPiece(capturedSquare, visualMove.capturedPiece);
    }
    animateMoveVisual(visualMove.move.from, visualMove.move.to, position);
    if (visualMove.move.flags.includes("k") || visualMove.move.flags.includes("q")) {
      const rank = visualMove.move.color === "w" ? 1 : 8;
      const rookFrom = `${visualMove.move.flags.includes("k") ? "h" : "a"}${rank}`;
      const rookTo = `${visualMove.move.flags.includes("k") ? "f" : "d"}${rank}`;
      animateMoveVisual(rookFrom, rookTo, position);
    }
  }

  for (const [square, record] of squareElements) {
    if (record.pieceElement.parentElement !== record.cell) record.cell.append(record.pieceElement);
    const piece = position.get(square);
    if (!piece) {
      record.pieceElement.classList.add("piece-hidden");
      record.pieceElement.classList.remove("has-piece", "white-piece", "black-piece");
      record.pieceElement.removeAttribute("data-color");
      record.pieceElement.removeAttribute("data-type");
      continue;
    }
    if (record.pieceElement.dataset.color !== piece.color || record.pieceElement.dataset.type !== piece.type) {
      updatePieceElement(record.pieceElement, piece);
    } else {
      record.pieceElement.classList.remove("piece-hidden");
      record.pieceElement.classList.add("has-piece");
    }
  }
}

function restorePiecesFromGame() {
  for (const record of squareElements.values()) {
    record.cell.querySelectorAll(".piece").forEach((piece) => {
      if (piece !== record.pieceElement) piece.remove();
    });
    if (record.pieceElement.parentElement !== record.cell) record.cell.append(record.pieceElement);
  }
  renderPieces(null);
}

function renderBoard() {
  ensureBoardStructure();
  const position = previewGame ?? game;
  const lastMove = position.history({ verbose: true }).at(-1);
  const visualMove = previewGame ? null : pendingVisualMove;
  pendingVisualMove = null;

  const rows = orientation === "w" ? [...Array(8).keys()].reverse() : [...Array(8).keys()];
  const columns = orientation === "w" ? [...Array(8).keys()] : [...Array(8).keys()].reverse();
  document.querySelector("#rank-labels").innerHTML = rows.map((rank) => `<span>${rank + 1}</span>`).join("");
  document.querySelector("#file-labels").innerHTML = columns.map((file) => `<span>${files[file]}</span>`).join("");

  for (const [square, record] of squareElements) {
    const piece = position.get(square);
    const file = files.indexOf(square[0]);
    const rank = Number(square[1]) - 1;
    const isLight = (rank + file) % 2 === 1;
    const { column, row } = gridPosition(square);
    const cell = record.cell;
    if (cell.style.gridColumn !== String(column + 1)) cell.style.gridColumn = column + 1;
    if (cell.style.gridRow !== String(row + 1)) cell.style.gridRow = row + 1;
    cell.setAttribute("aria-label", `${square}${piece ? `, ${piece.color === "w" ? "white" : "black"} ${piece.type}` : ""}`);
    cell.classList.toggle("last-move", Boolean(lastMove && [lastMove.from, lastMove.to].includes(square)));
    cell.classList.toggle("selected", selectedSquare === square);
    cell.classList.toggle("in-check", Boolean(position.isCheck() && piece?.type === "k" && piece.color === position.turn()));
    cell.classList.toggle("analysis-origin", Boolean(suggestedMove?.fen === position.fen() && suggestedMove.from === square));
    cell.classList.toggle("analysis-target", Boolean(suggestedMove?.fen === position.fen() && suggestedMove.to === square));
    cell.draggable = Boolean(!previewGame && piece && piece.color === game.turn() && !game.isGameOver() && !botThinking);

    const target = legalTargets.find((move) => move.to === square);
    record.marker.hidden = !target;
    record.marker.className = piece ? "capture-marker" : "move-marker";
    record.rankLabel.hidden = file !== (orientation === "w" ? 0 : 7);
    record.rankLabel.textContent = rank + 1;
    record.rankLabel.classList.toggle("coordinate-light", isLight);
    record.fileLabel.hidden = rank !== (orientation === "w" ? 0 : 7);
    record.fileLabel.textContent = files[file];
    record.fileLabel.classList.toggle("coordinate-light", isLight);
  }

  renderPieces(visualMove, position);
  const squareCount = boardElement.querySelectorAll(":scope > .square").length;
  let pieceCount = boardElement.querySelectorAll(".piece.has-piece:not(.captured-piece)").length;
  const expectedPieceCount = position.board().flat().filter(Boolean).length;
  if (pieceCount !== expectedPieceCount) {
    console.error("[chessboard] Piece count mismatch; restoring pieces from chess.js.", {
      rendered: pieceCount,
      expected: expectedPieceCount,
    });
    restorePiecesFromGame();
    pieceCount = boardElement.querySelectorAll(".piece.has-piece:not(.captured-piece)").length;
  }
  console.assert(squareCount === 64, "Chessboard must render exactly 64 squares.", { actual: squareCount });
  console.assert(pieceCount === expectedPieceCount, "Rendered piece count must match chess.js.", {
    rendered: pieceCount,
    expected: expectedPieceCount,
  });
  logBoard("board render", { squares: squareCount, pieces: pieceCount, fen: position.fen() });
}

function onSquareClick(square) {
  if (previewGame || game.isGameOver() || botThinking || game.turn() !== "w") return;
  if (selectedSquare) {
    const move = legalTargets.find((candidate) => candidate.to === square);
    if (move) {
      if (move.flags.includes("p")) showPromotion(selectedSquare, square);
      else attemptMove(selectedSquare, square);
      return;
    }
  }
  const piece = game.get(square);
  if (piece && piece.color === game.turn()) {
    selectedSquare = square;
    legalTargets = game.moves({ square, verbose: true });
  } else {
    selectedSquare = null;
    legalTargets = [];
  }
  renderBoard();
}

function handleMoveIntent(from, to) {
  const move = game.moves({ square: from, verbose: true }).find((candidate) => candidate.to === to);
  logBoard("legal move validation", { from, to, legal: Boolean(move), input: "drag" });
  if (!move) return;
  if (move.flags.includes("p")) showPromotion(from, to);
  else attemptMove(from, to);
}

function attemptMove(from, to, promotion = "q") {
  const legalMove = game.moves({ square: from, verbose: true }).find((candidate) => (
    candidate.to === to && (!candidate.promotion || candidate.promotion === promotion)
  ));
  logBoard("legal move validation", { from, to, promotion, legal: Boolean(legalMove), input: "player" });
  if (!legalMove) {
    showToast("That move isn't legal");
    return null;
  }
  try {
    const move = applyGameMove({ from, to, promotion });
    selectedSquare = null;
    legalTargets = [];
    if (game.isGameOver()) {
      renderAll();
      return;
    }
    makeBotMove();
    return move;
  } catch {
    showToast("That move isn't legal");
    return null;
  }
}

function scoreInPawns(score) {
  if (!score) return null;
  return score.kind === "mate" ? Math.sign(score.value) * 100 : score.value;
}

function classifyEvaluationChange(before, after, color) {
  const beforeScore = scoreInPawns(before);
  const afterScore = scoreInPawns(after);
  if (beforeScore === null || afterScore === null) return null;

  const direction = color === "w" ? 1 : -1;
  const gain = (afterScore - beforeScore) * direction;
  const loss = Math.max(0, -gain);
  let label;
  if (gain >= 3) label = "Brilliant";
  else if (gain >= 1.5) label = "Great";
  else if (loss <= 0.02) label = "Best";
  else if (loss <= 0.1) label = "Excellent";
  else if (loss <= 0.25) label = "Good";
  else if (loss <= 0.5) label = "Inaccuracy";
  else if (loss <= 1) label = "Mistake";
  else label = "Blunder";
  return { label, loss, gain };
}

function updateAccuracyDisplay() {
  const totals = { w: [], b: [] };
  for (const result of moveClassifications.values()) {
    totals[result.color].push(result.loss);
  }
  const accuracy = (losses) => losses.length
    ? `${Math.round(100 * Math.exp(-losses.reduce((sum, loss) => sum + loss, 0) / losses.length / 3))}%`
    : "—";
  document.querySelector("#player-accuracy").textContent = accuracy(totals.w);
  document.querySelector("#ai-accuracy").textContent = accuracy(totals.b);
}

function updateMoveQuality(ply, result) {
  moveClassifications.set(ply, { ...result, color: game.history({ verbose: true })[ply - 1]?.color });
  const button = moveList.querySelector(`[data-ply="${ply}"]`);
  if (button) renderMoveQuality(button, moveClassifications.get(ply));
  updateAccuracyDisplay();
}

function getMoveEvaluationRecord(ply) {
  const existing = pendingMoveEvaluations.get(ply);
  if (existing) return existing;
  const move = game.history({ verbose: true })[ply - 1];
  if (!move) return null;
  const beforeFen = positionAtPly(ply - 1).fen();
  const afterFen = positionAtPly(ply).fen();
  const record = {
    beforeFen,
    afterFen,
    beforeScore: completedEvaluationByFen.get(beforeFen) ?? evaluationByFen.get(beforeFen),
    color: move.color,
  };
  pendingMoveEvaluations.set(ply, record);
  return record;
}

function renderMoveQuality(button, result) {
  button.querySelector(".move-quality")?.remove();
  button.setAttribute(
    "aria-label",
    result
      ? `Move ${button.dataset.ply}: ${button.dataset.san}, ${result.label}`
      : `Move ${button.dataset.ply}: ${button.dataset.san}`,
  );
  if (!result) return;
  const badge = document.createElement("span");
  badge.className = `move-quality quality-${result.label.toLowerCase()}`;
  badge.textContent = result.label;
  button.append(badge);
}

function finalizeMoveEvaluation(ply, afterFen, afterScore) {
  const pending = getMoveEvaluationRecord(ply);
  if (!pending || pending.afterFen !== afterFen) return;
  const beforeScore = pending.beforeScore
    ?? completedEvaluationByFen.get(pending.beforeFen)
    ?? evaluationByFen.get(pending.beforeFen);
  if (!beforeScore) return;
  const result = classifyEvaluationChange(beforeScore, afterScore, pending.color);
  if (result) updateMoveQuality(ply, result);
}

function ensureMoveClassification(ply, afterFen, afterScore) {
  const pending = getMoveEvaluationRecord(ply);
  if (!pending || pending.afterFen !== afterFen) return;
  pending.afterScore = afterScore;
  const beforeScore = pending.beforeScore
    ?? completedEvaluationByFen.get(pending.beforeFen)
    ?? evaluationByFen.get(pending.beforeFen);
  if (beforeScore) {
    finalizeMoveEvaluation(ply, afterFen, afterScore);
    return;
  }
  if (pending.comparisonRequested || !analysisClient) return;
  pending.comparisonRequested = true;
  analysisClient.analyze(pending.beforeFen, {
    kind: "comparison",
    fen: pending.beforeFen,
    ply,
    afterFen,
    afterScore,
  });
}

function resetPendingComparisons() {
  for (const pending of pendingMoveEvaluations.values()) {
    pending.comparisonRequested = false;
  }
}

function updateEvaluationBar(score) {
  if (!score) return;
  const value = scoreInPawns(score);
  const bounded = Math.max(-12, Math.min(12, value));
  const whitePercent = 100 / (1 + Math.exp(-0.8 * bounded));
  evaluationWhiteFill.style.height = `${whitePercent}%`;
  evaluationBar.setAttribute("aria-label", `White evaluation ${formatEvaluation(score)}`);
}

function moveToSan(fen, uci) {
  const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(uci ?? "");
  if (!match) return null;
  const position = new Chess(fen);
  try {
    return position.move({
      from: match[1],
      to: match[2],
      ...(match[3] ? { promotion: match[3] } : {}),
    }).san;
  } catch {
    return null;
  }
}

function variationToSan(fen, pv) {
  const position = new Chess(fen);
  const sans = [];
  for (const uci of pv) {
    const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(uci);
    if (!match) break;
    try {
      sans.push(position.move({
        from: match[1],
        to: match[2],
        ...(match[3] ? { promotion: match[3] } : {}),
      }).san);
    } catch {
      break;
    }
  }
  return sans;
}

function renderAnalysisCandidates(lines, fen) {
  const container = document.querySelector("#analysis-candidates");
  container.replaceChildren();
  if (!lines.length) {
    const placeholder = document.createElement("p");
    placeholder.className = "analysis-placeholder";
    placeholder.textContent = "Waiting for Stockfish to evaluate this position…";
    container.append(placeholder);
    return;
  }

  for (const line of lines.slice(0, 3)) {
    const sans = variationToSan(fen, line.pv);
    const row = document.createElement("div");
    row.className = "analysis-candidate";
    const rank = document.createElement("span");
    rank.className = "candidate-rank";
    rank.textContent = `${line.multipv}.`;
    const move = document.createElement("strong");
    move.className = "candidate-move";
    move.textContent = sans[0] ?? "—";
    const continuation = document.createElement("span");
    continuation.className = "candidate-continuation";
    continuation.textContent = sans.slice(1, 5).join(" ") || "—";
    const evaluation = document.createElement("strong");
    evaluation.className = "candidate-evaluation";
    evaluation.textContent = formatEvaluation(line.score);
    row.append(rank, move, continuation, evaluation);
    container.append(row);
  }
}

function updatePositionStatus(fen, context) {
  const statusElement = document.querySelector("#analysis-position-status");
  const position = context.kind === "current" && fen === game.fen()
    ? game
    : context.kind === "history" && previewGame && previewPly === context.ply
      ? previewGame
      : new Chess(fen);
  let status = "In progress";
  if (position.isCheckmate()) status = "Checkmate";
  else if (position.isStalemate()) status = "Stalemate";
  else if (position.isDraw()) status = "Draw";
  else if (position.isCheck()) status = "Check";
  if (context.kind === "history") status = `Move ${context.ply} · ${status}`;
  statusElement.textContent = `Position status: ${status}`;
}

function updateSuggestedMove(line, fen) {
  const uci = line?.pv?.[0];
  const san = moveToSan(fen, uci);
  const match = /^([a-h][1-8])([a-h][1-8])/.exec(uci ?? "");
  suggestedMove = san && match ? { fen, from: match[1], to: match[2] } : null;
  document.querySelector("#analysis-best-move").textContent = san ?? "—";
  for (const [square, record] of squareElements) {
    record.cell.classList.toggle("analysis-origin", Boolean(suggestedMove?.fen === (previewGame ?? game).fen() && suggestedMove.from === square));
    record.cell.classList.toggle("analysis-target", Boolean(suggestedMove?.fen === (previewGame ?? game).fen() && suggestedMove.to === square));
  }
}

function handleAnalysisUpdate(lines, context, complete = false, bestMove = null) {
  const bestLine = lines.find((line) => line.multipv === 1) ?? lines[0];
  if (bestLine) {
    evaluationByFen.set(context.fen, bestLine.score);
    if (complete) completedEvaluationByFen.set(context.fen, bestLine.score);
    if (context.kind === "comparison") {
      if (complete) {
        const pending = pendingMoveEvaluations.get(context.ply);
        if (pending?.afterFen === context.afterFen) {
          pending.beforeScore = bestLine.score;
          pending.comparisonRequested = false;
          ensureMoveClassification(context.ply, context.afterFen, context.afterScore);
        }
      }
      return;
    }
  }
  const displayContext = analysisDisplayContext;
  if (!analysisMode || !displayContext || displayContext.fen !== context.fen
    || displayContext.kind !== context.kind || displayContext.ply !== context.ply) return;
  if (bestLine) {
    document.querySelector("#analysis-evaluation").textContent = formatEvaluation(bestLine.score);
    updateEvaluationBar(bestLine.score);
    updateSuggestedMove(bestLine, context.fen);
    document.querySelector("#analysis-depth").textContent = String(bestLine.depth);
    document.querySelector("#analysis-nodes").textContent = bestLine.nodes.toLocaleString();
    document.querySelector("#analysis-pv").textContent = variationToSan(context.fen, bestLine.pv).join(" ") || "—";
    renderAnalysisCandidates(lines, context.fen);
    if (context.kind === "current" && complete) {
      ensureMoveClassification(context.ply, context.fen, bestLine.score);
    } else if (context.kind === "current") {
      finalizeMoveEvaluation(context.ply, context.fen, bestLine.score);
    }
    if (context.kind === "history" && complete && context.ply > 0) {
      ensureMoveClassification(context.ply, context.fen, bestLine.score);
    }
    document.querySelector("#analysis-engine-state").textContent = complete
      ? "Analysis complete"
      : `Analyzing · depth ${bestLine.depth}`;
  } else if (complete && bestMove) {
    const san = moveToSan(context.fen, `${bestMove.from}${bestMove.to}${bestMove.promotion ?? ""}`);
    document.querySelector("#analysis-best-move").textContent = san ?? "—";
    document.querySelector("#analysis-engine-state").textContent = "Analysis complete";
  }
  updatePositionStatus(context.fen, context);
}

function ensureAnalysisClient() {
  if (analysisClient) return;
  try {
    analysisClient = new AnalysisClient({
      workerUrl: `${import.meta.env.BASE_URL}stockfish/stockfish-19-lite-single.js`,
      depth: 18,
      multiPV: 3,
      onInfo(lines, context) {
        handleAnalysisUpdate(lines, context);
      },
      onComplete(lines, context, bestMove) {
        handleAnalysisUpdate(lines, context, true, bestMove);
      },
      onError(message) {
        analysisClient = null;
        resetPendingComparisons();
        document.querySelector("#analysis-engine-state").textContent = "Unavailable";
        showToast(`Analysis engine error: ${message}`);
      },
    });
  } catch (error) {
    document.querySelector("#analysis-engine-state").textContent = "Unavailable";
    showToast(`Analysis engine error: ${error.message}`);
  }
}

function scheduleAnalysis(fen, context, force = false) {
  if (!analysisMode) return;
  const samePosition = analysisDisplayContext?.fen === fen
    && analysisDisplayContext.kind === context.kind
    && analysisDisplayContext.ply === context.ply;
  if (samePosition && !force) return;
  window.clearTimeout(analysisTimer);
  resetPendingComparisons();
  analysisClient?.stop();
  const requestContext = { ...context, fen };
  analysisDisplayContext = requestContext;
  suggestedMove = null;
  document.querySelector("#analysis-engine-state").textContent = "Starting analysis…";
  document.querySelector("#analysis-best-move").textContent = "—";
  document.querySelector("#analysis-depth").textContent = "—";
  document.querySelector("#analysis-nodes").textContent = "—";
  document.querySelector("#analysis-pv").textContent = "—";
  renderAnalysisCandidates([], fen);
  updatePositionStatus(fen, context);
  for (const record of squareElements.values()) {
    record.cell.classList.remove("analysis-origin", "analysis-target");
  }
  const cachedScore = completedEvaluationByFen.get(fen) ?? evaluationByFen.get(fen);
  if (cachedScore) {
    document.querySelector("#analysis-evaluation").textContent = formatEvaluation(cachedScore);
    updateEvaluationBar(cachedScore);
  } else {
    document.querySelector("#analysis-evaluation").textContent = "—";
  }
  ensureAnalysisClient();
  analysisTimer = window.setTimeout(() => {
    analysisClient?.analyze(fen, requestContext);
  }, 140);
}

function toggleAnalysisMode() {
  analysisMode = !analysisMode;
  analysisToggle.setAttribute("aria-pressed", String(analysisMode));
  analysisToggle.setAttribute("aria-expanded", String(analysisMode));
  analysisToggle.classList.toggle("is-active", analysisMode);
  analysisPanel.hidden = !analysisMode;
  evaluationBar.hidden = !analysisMode;
  if (analysisMode) {
    scheduleAnalysis(
      (previewGame ?? game).fen(),
      previewGame ? { kind: "history", ply: previewPly } : { kind: "current", ply: game.history().length },
      true,
    );
    return;
  }
  window.clearTimeout(analysisTimer);
  resetPendingComparisons();
  analysisClient?.stop();
  analysisDisplayContext = null;
  previewGame = null;
  previewPly = null;
  suggestedMove = null;
  renderBoard();
}

function positionAtPly(ply) {
  const position = new Chess();
  for (const move of game.history({ verbose: true }).slice(0, ply)) {
    position.move({ from: move.from, to: move.to, ...(move.promotion ? { promotion: move.promotion } : {}) });
  }
  return position;
}

function previewHistoryMove(ply) {
  if (!analysisMode) return;
  if (previewPly === ply && previewGame) return;
  previewPly = ply;
  previewGame = positionAtPly(ply);
  renderBoard();
  scheduleAnalysis(previewGame.fen(), { kind: "history", ply }, true);
}

function clearHistoryPreview(ply) {
  if (previewPly !== ply) return;
  previewGame = null;
  previewPly = null;
  renderBoard();
  scheduleAnalysis(game.fen(), { kind: "current", ply: game.history().length }, true);
}

function applyGameMove(moveSpec) {
  const beforeFen = game.fen();
  const beforeScore = completedEvaluationByFen.get(beforeFen) ?? evaluationByFen.get(beforeFen);
  const movingPiece = game.get(moveSpec.from);
  const destinationPiece = game.get(moveSpec.to);
  const isEnPassant = movingPiece?.type === "p" && moveSpec.from[0] !== moveSpec.to[0] && !destinationPiece;
  const capturedSquare = destinationPiece
    ? moveSpec.to
    : isEnPassant
      ? `${moveSpec.to[0]}${moveSpec.from[1]}`
      : null;
  const capturedPiece = capturedSquare ? game.get(capturedSquare) : null;
  const move = game.move(moveSpec);
  const ply = game.history().length;
  pendingMoveEvaluations.set(ply, {
    beforeFen,
    afterFen: game.fen(),
    beforeScore,
    color: move.color,
  });
  const afterScore = completedEvaluationByFen.get(game.fen()) ?? evaluationByFen.get(game.fen());
  if (afterScore) finalizeMoveEvaluation(ply, game.fen(), afterScore);
  pendingVisualMove = { move, capturedPiece, capturedSquare };
  logBoard("move played", { from: move.from, to: move.to, san: move.san, color: move.color, fen: game.fen() });

  const isFirstMove = !gameStarted;
  if (isFirstMove) {
    playSound("game-start");
    gameStarted = true;
  }
  if (game.isCheckmate()) playSound(move.color === "w" ? "victory" : "defeat");
  else if (game.isCheck()) playSound("check");
  else if (move.flags.includes("p")) playSound("promote");
  else if (move.flags.includes("k") || move.flags.includes("q")) playSound("castle");
  else if (capturedPiece) playSound("capture");
  else if (!isFirstMove) playSound("move");
  return move;
}

function showPromotion(from, to) {
  const dialog = document.querySelector("#promotion-dialog");
  const options = document.querySelector("#promotion-options");
  options.innerHTML = "";
  for (const type of ["q", "r", "b", "n"]) {
    const button = document.createElement("button");
    button.className = "promotion-option";
    button.type = "button";
    button.setAttribute("aria-label", `Promote to ${type}`);
    button.append(createPieceElement({ color: "w", type }));
    const label = document.createElement("span");
    label.textContent = type.toUpperCase();
    button.append(label);
    button.addEventListener("click", () => {
      dialog.hidden = true;
      attemptMove(from, to, type);
    });
    options.append(button);
  }
  dialog.hidden = false;
  options.querySelector("button")?.focus();
}

function makeBotMove() {
  botThinking = true;
  renderAll();
  const token = gameToken;
  stockfish.requestMove(game.fen(), (move) => {
    if (token !== gameToken) return;
    if (game.isGameOver()) {
      botThinking = false;
      renderAll();
      return;
    }
    if (!move) {
      botThinking = false;
      renderAll();
      showToast("Stockfish did not return a move. Try undoing or starting a new game.");
      return;
    }
    const legalMove = game.moves({ verbose: true }).some((candidate) => (
      candidate.from === move.from
      && candidate.to === move.to
      && (!candidate.promotion || candidate.promotion === move.promotion)
    ));
    logBoard("legal move validation", { from: move.from, to: move.to, legal: legalMove, input: "stockfish" });
    if (!legalMove) {
      botThinking = false;
      renderAll();
      showToast("Stockfish returned an illegal move. Please start a new game.");
      return;
    }
    try {
      applyGameMove(move);
    } catch {
      botThinking = false;
      renderAll();
      showToast("Stockfish returned an illegal move. Please start a new game.");
      return;
    }
    botThinking = false;
    renderAll();
  });
}

function renderHistory() {
  const history = game.history({ verbose: true });
  if (!history.length) {
    moveList.innerHTML = `<div class="empty-history"><span class="history-knight">♘</span><span>Your moves will appear here</span></div>`;
  } else {
    moveList.innerHTML = "";
    for (let index = 0; index < history.length; index += 2) {
      const row = document.createElement("div");
      row.className = `move-row ${index === history.length - 1 || index + 1 === history.length - 1 ? "latest-move" : ""}`;
      const number = document.createElement("span");
      number.className = "move-number";
      number.textContent = `${index / 2 + 1}.`;
      row.append(number);
      for (const moveIndex of [index, index + 1]) {
        const move = history[moveIndex];
        if (!move) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "history-move";
        button.dataset.ply = String(moveIndex + 1);
        button.dataset.san = move.san;
        const san = document.createElement("span");
        san.className = "history-san";
        san.textContent = move.san;
        button.append(san);
        renderMoveQuality(button, moveClassifications.get(moveIndex + 1));
        button.addEventListener("mouseenter", () => previewHistoryMove(moveIndex + 1));
        button.addEventListener("mouseleave", () => clearHistoryPreview(moveIndex + 1));
        button.addEventListener("focus", () => previewHistoryMove(moveIndex + 1));
        button.addEventListener("blur", () => clearHistoryPreview(moveIndex + 1));
        row.append(button);
      }
      moveList.append(row);
    }
    moveList.scrollTop = moveList.scrollHeight;
  }
  const moveCount = Math.ceil(history.length / 2);
  document.querySelector("#move-count").textContent = `${moveCount} ${moveCount === 1 ? "MOVE" : "MOVES"}`;
  undoButton.disabled = history.length === 0 || botThinking;
  updateAccuracyDisplay();
}

function renderStatus() {
  const title = document.querySelector("#status-title");
  const subtitle = document.querySelector("#status-subtitle");
  const indicator = document.querySelector("#status-indicator");
  const icon = document.querySelector("#turn-icon");
  const playerCaption = document.querySelector("#player-caption");
  indicator.className = "status-indicator";

  if (game.isCheckmate()) {
    title.textContent = game.turn() === "w" ? "Checkmate — bot wins" : "Checkmate — you win!";
    subtitle.textContent = "That was a good game.";
    playerCaption.textContent = game.turn() === "w" ? "Game complete" : "Well played";
    indicator.classList.add("status-finished");
  } else if (game.isDraw()) {
    title.textContent = "Game drawn";
    subtitle.textContent = game.isStalemate() ? "Stalemate" : game.isThreefoldRepetition() ? "Threefold repetition" : "Draw by chess rules";
    playerCaption.textContent = "Game complete";
    indicator.classList.add("status-finished");
  } else if (botThinking) {
    title.textContent = "Bot is thinking";
    subtitle.textContent = "Finding a move…";
    playerCaption.textContent = "Thinking";
    indicator.classList.add("status-thinking");
  } else if (game.isCheck()) {
    title.textContent = game.turn() === "w" ? "You are in check" : "Bot is in check";
    subtitle.textContent = game.turn() === "w" ? "Find a safe square for your king" : "Your move was a check";
    indicator.classList.add("status-check");
  } else {
    title.textContent = game.turn() === "w" ? "Your move" : "Bot to move";
    subtitle.textContent = game.turn() === "w" ? "Play as White" : "Black to play";
    playerCaption.textContent = game.turn() === "w" ? "Ready when you are" : "Your turn is coming up";
  }
  icon.textContent = game.turn() === "w" ? "♔" : "♚";
  icon.classList.toggle("black-turn-icon", game.turn() === "b");
}

function renderAll() {
  renderBoard();
  renderHistory();
  renderStatus();
  if (analysisMode && !previewGame) {
    scheduleAnalysis(game.fen(), { kind: "current", ply: game.history().length });
  }
}

function startNewGame() {
  game.reset();
  pendingMoveEvaluations.clear();
  moveClassifications.clear();
  previewGame = null;
  previewPly = null;
  gameToken += 1;
  stockfish.cancelSearch();
  pendingVisualMove = null;
  gameStarted = true;
  playSound("game-start");
  botThinking = false;
  selectedSquare = null;
  legalTargets = [];
  const skill = Number(document.querySelector("#level-select").value);
  const level = levels.find((candidate) => candidate.skill === skill);
  document.querySelector("#bot-rating").textContent = `Skill ${skill}`;
  document.querySelector("#bot-caption").textContent = `Stockfish · ${level.label}`;
  renderAll();
}

function undoTurn() {
  if (game.history().length === 0 || botThinking) return;
  game.undo();
  if (game.turn() === "b") game.undo();
  const currentPly = game.history().length;
  for (const ply of pendingMoveEvaluations.keys()) {
    if (ply > currentPly) pendingMoveEvaluations.delete(ply);
  }
  for (const ply of moveClassifications.keys()) {
    if (ply > currentPly) moveClassifications.delete(ply);
  }
  previewGame = null;
  previewPly = null;
  stockfish.cancelSearch();
  selectedSquare = null;
  legalTargets = [];
  gameToken += 1;
  renderAll();
  showToast("Last turn taken back");
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => toast.classList.remove("visible"), 1800);
}

function playSound(name) {
  try {
    soundEffects.play(name);
  } catch (error) {
    showToast(`Audio could not play: ${error.message}`);
  }
}

const stockfish = new StockfishClient({
  workerUrl: `${import.meta.env.BASE_URL}stockfish/stockfish-19-lite-single.js`,
  onError(message) {
    botThinking = false;
    renderAll();
    showToast(`Stockfish error: ${message}`);
  },
});
stockfish.setSkillLevel(Number(document.querySelector("#level-select").value));

document.querySelector("#new-game-button").addEventListener("click", startNewGame);
document.querySelector("#level-select").addEventListener("change", () => {
  stockfish.setSkillLevel(Number(document.querySelector("#level-select").value));
  startNewGame();
});
document.querySelector("#flip-board").addEventListener("click", () => {
  orientation = orientation === "w" ? "b" : "w";
  renderBoard();
});
document.querySelector("#sound-toggle").addEventListener("click", (event) => {
  const button = event.currentTarget;
  const muted = soundEffects.setMuted(!soundEffects.muted);
  button.setAttribute("aria-pressed", String(muted));
  button.setAttribute("aria-label", muted ? "Unmute sounds" : "Mute sounds");
  button.setAttribute("title", muted ? "Unmute sounds" : "Mute sounds");
  button.classList.toggle("is-muted", muted);
});
undoButton.addEventListener("click", undoTurn);
analysisToggle.addEventListener("click", toggleAnalysisMode);
document.querySelector("#promotion-dialog").addEventListener("click", (event) => {
  if (event.target.id === "promotion-dialog") event.currentTarget.hidden = true;
});

initializeBoard();
renderAll();
