import assert from "node:assert/strict";
import test from "node:test";
import { StockfishClient } from "./stockfish-client.js";

class FakeWorker {
  listeners = new Map();
  messages = [];
  terminated = false;

  addEventListener(type, listener) {
    this.listeners.set(type, listener);
  }

  postMessage(message) {
    this.messages.push(message);
  }

  terminate() {
    this.terminated = true;
  }

  emit(data) {
    this.listeners.get("message")({ data });
  }
}

function createReadyClient(skillLevel = 8) {
  const worker = new FakeWorker();
  const client = new StockfishClient({
    workerUrl: "/stockfish/engine.js",
    WorkerClass: class {
      constructor() {
        return worker;
      }
    },
  });
  client.setSkillLevel(skillLevel);
  worker.emit("uciok");
  assert.equal(worker.messages.at(-2), `setoption name Skill Level value ${skillLevel}`);
  assert.equal(worker.messages.at(-1), "isready");
  worker.emit("readyok");
  return { client, worker };
}

test("initializes UCI, applies the selected skill, and plays the returned move", () => {
  const { client, worker } = createReadyClient(15);
  let move;

  client.requestMove("some fen", (bestMove) => { move = bestMove; });

  assert.deepEqual(worker.messages.slice(-2), ["position fen some fen", "go movetime 1000"]);
  worker.emit("bestmove e7e5 ponder g1f3");
  assert.deepEqual(move, { from: "e7", to: "e5" });
});

test("queues the position until the engine is ready and parses promotions", () => {
  const worker = new FakeWorker();
  const client = new StockfishClient({
    workerUrl: "/stockfish/engine.js",
    WorkerClass: class {
      constructor() {
        return worker;
      }
    },
  });
  let move;

  client.requestMove("promotion fen", (bestMove) => { move = bestMove; });
  worker.emit("uciok");
  worker.emit("readyok");
  worker.emit("bestmove a2a1n");

  assert.deepEqual(move, { from: "a2", to: "a1", promotion: "n" });
});

test("does not deliver a bestmove from a cancelled search", () => {
  const { client, worker } = createReadyClient();
  let callbackCalled = false;

  client.requestMove("some fen", () => { callbackCalled = true; });
  client.cancelSearch();
  worker.emit("bestmove e7e5");

  assert.ok(worker.messages.includes("stop"));
  assert.equal(callbackCalled, false);
});

test("surfaces worker errors and terminates the failed worker", () => {
  const worker = new FakeWorker();
  let error;
  const client = new StockfishClient({
    workerUrl: "/stockfish/engine.js",
    WorkerClass: class {
      constructor() {
        return worker;
      }
    },
    onError: (message) => { error = message; },
  });

  client.handleMessage("uciok");
  client.fail("engine failure");

  assert.equal(error, "engine failure");
  assert.equal(worker.terminated, true);
});
