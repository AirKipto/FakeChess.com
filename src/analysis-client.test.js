import assert from "node:assert/strict";
import test from "node:test";
import { AnalysisClient, formatEvaluation, parseAnalysisInfo } from "./analysis-client.js";

class FakeWorker {
  listeners = new Map();
  messages = [];

  addEventListener(type, listener) {
    this.listeners.set(type, listener);
  }

  postMessage(message) {
    this.messages.push(message);
  }

  terminate() {}

  emit(data) {
    this.listeners.get("message")({ data });
  }
}

function createReadyAnalysisClient(options = {}) {
  const worker = new FakeWorker();
  const client = new AnalysisClient({
    workerUrl: "/stockfish/analysis.js",
    WorkerClass: class {
      constructor() {
        return worker;
      }
    },
    ...options,
  });
  worker.emit("uciok");
  assert.ok(worker.messages.includes("setoption name MultiPV value 3"));
  assert.ok(worker.messages.includes("isready"));
  worker.emit("readyok");
  return { client, worker };
}

test("parses MultiPV and normalizes UCI scores to White's perspective", () => {
  const fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1";
  const info = parseAnalysisInfo("info depth 17 multipv 2 score cp 130 nodes 5500 pv e7e5 g1f3", fen);

  assert.equal(info.multipv, 2);
  assert.equal(info.depth, 17);
  assert.equal(info.score.value, -1.3);
  assert.equal(formatEvaluation(info.score), "-1.3");
});

test("formats positive evaluations and mate scores", () => {
  assert.equal(formatEvaluation({ kind: "cp", value: 0 }), "+0.0");
  assert.equal(formatEvaluation({ kind: "cp", value: 3.8 }), "+3.8");
  assert.equal(formatEvaluation({ kind: "mate", value: -3 }), "-M3");
  assert.equal(parseAnalysisInfo(
    "info depth 18 multipv 1 score mate 3 nodes 100 pv e7e8",
    "8/4k3/8/8/8/8/8/4K3 b - - 0 1",
  ).score.value, -3);
});

test("requests MultiPV depth analysis and reports top candidate lines", () => {
  let latestLines = [];
  let completed;
  const { client, worker } = createReadyAnalysisClient({
    depth: 18,
    multiPV: 3,
    onInfo: (lines) => { latestLines = lines; },
    onComplete: (lines, context, move) => { completed = { lines, context, move }; },
  });
  const fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

  const context = { kind: "current" };
  client.analyze(fen, context);
  assert.deepEqual(worker.messages.slice(-2), [`position fen ${fen}`, "go depth 18"]);
  worker.emit("info depth 18 multipv 1 score cp 42 nodes 8000 pv e2e4");
  worker.emit("info depth 18 multipv 2 score cp 30 nodes 8000 pv d2d4");
  worker.emit("bestmove e2e4");

  assert.equal(latestLines.length, 2);
  assert.equal(latestLines[0].multipv, 1);
  assert.deepEqual(completed, {
    lines: latestLines,
    context,
    move: { from: "e2", to: "e4" },
  });
});

test("parses a promotion bestmove from the analysis worker", () => {
  let completed;
  const { client, worker } = createReadyAnalysisClient({
    onComplete: (lines, context, move) => { completed = move; },
  });
  const fen = "7k/P7/8/8/8/8/8/7K w - - 0 1";
  client.analyze(fen, { kind: "current", fen });
  worker.emit("info depth 18 multipv 1 score mate 2 nodes 100 pv a7a8q");
  worker.emit("bestmove a7a8q");

  assert.deepEqual(completed, { from: "a7", to: "a8", promotion: "q" });
});

test("stops stale search and analyzes the newest position", () => {
  const { client, worker } = createReadyAnalysisClient();
  const firstFen = "first";
  const nextFen = "next";
  client.analyze(firstFen, { kind: "current" });
  client.analyze(nextFen, { kind: "current" });
  assert.equal(worker.messages.at(-1), "stop");
  worker.emit("bestmove e2e4");
  assert.deepEqual(worker.messages.slice(-2), [`position fen ${nextFen}`, "go depth 18"]);
});
