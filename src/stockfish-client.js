function parseBestMove(line) {
  const token = /^bestmove\s+(\S+)/.exec(line)?.[1];
  if (!token || token === "(none)" || token === "0000") return null;
  const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(token);
  if (!match) return null;
  return { from: match[1], to: match[2], ...(match[3] ? { promotion: match[3] } : {}) };
}

export class StockfishClient {
  constructor({ workerUrl, WorkerClass = Worker, onError = () => {} }) {
    if (!workerUrl) throw new Error("A Stockfish worker URL is required");

    this.onError = onError;
    this.worker = new WorkerClass(workerUrl);
    this.skillLevel = 8;
    this.appliedSkillLevel = null;
    this.applyingSkillLevel = null;
    this.initialized = false;
    this.ready = false;
    this.waitingForReady = false;
    this.activeRequest = null;
    this.pendingRequest = null;
    this.stopRequested = false;
    this.cancelledRequest = false;
    this.failed = false;

    this.worker.addEventListener("message", (event) => this.handleMessage(event.data));
    this.worker.addEventListener("error", (event) => {
      event.preventDefault();
      this.fail(event.message || "The worker failed to load.");
    });
    this.worker.addEventListener("messageerror", () => {
      this.fail("The worker sent a message that could not be read.");
    });
    this.send("uci");
  }

  setSkillLevel(skillLevel) {
    if (![1, 8, 15, 20].includes(skillLevel)) {
      throw new RangeError(`Unsupported Stockfish skill level: ${skillLevel}`);
    }
    this.skillLevel = skillLevel;
    this.pump();
  }

  requestMove(fen, onBestMove) {
    if (this.failed) {
      this.onError("The Stockfish worker is unavailable. Reload the page to try again.");
      return;
    }
    this.pendingRequest = { fen, onBestMove };
    if (this.activeRequest && !this.stopRequested) {
      this.cancelledRequest = true;
      this.stopRequested = true;
      this.send("stop");
      return;
    }
    this.pump();
  }

  cancelSearch() {
    this.pendingRequest = null;
    if (this.activeRequest && !this.stopRequested) {
      this.cancelledRequest = true;
      this.stopRequested = true;
      this.send("stop");
    }
  }

  handleMessage(data) {
    if (typeof data !== "string") return;
    const line = data.trim();

    if (line === "uciok") {
      this.initialized = true;
      this.pump();
      return;
    }
    if (line === "readyok") {
      this.waitingForReady = false;
      this.ready = true;
      this.appliedSkillLevel = this.applyingSkillLevel;
      this.applyingSkillLevel = null;
      this.pump();
      return;
    }
    if (!line.startsWith("bestmove ")) return;

    const request = this.activeRequest;
    const cancelled = this.cancelledRequest;
    this.activeRequest = null;
    this.cancelledRequest = false;
    this.stopRequested = false;
    if (request && !cancelled) {
      try {
        request.onBestMove(parseBestMove(line));
      } catch (error) {
        this.fail(`Could not apply Stockfish's move: ${error.message}`);
        return;
      }
    }
    this.pump();
  }

  pump() {
    if (this.failed || !this.initialized || this.activeRequest || this.stopRequested) return;
    if (this.appliedSkillLevel !== this.skillLevel) {
      if (this.waitingForReady) return;
      this.ready = false;
      this.waitingForReady = true;
      this.applyingSkillLevel = this.skillLevel;
      this.send(`setoption name Skill Level value ${this.skillLevel}`);
      this.send("isready");
      return;
    }
    if (!this.ready || !this.pendingRequest) return;

    this.activeRequest = this.pendingRequest;
    this.pendingRequest = null;
    this.send(`position fen ${this.activeRequest.fen}`);
    this.send("go movetime 1000");
  }

  send(command) {
    if (this.failed) return;
    try {
      this.worker.postMessage(command);
    } catch (error) {
      this.fail(`Could not send a command to Stockfish: ${error.message}`);
    }
  }

  fail(message) {
    if (this.failed) return;
    this.failed = true;
    this.activeRequest = null;
    this.pendingRequest = null;
    this.worker.terminate();
    this.onError(message);
  }
}
