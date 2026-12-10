function fieldValue(fields, name) {
  const index = fields.indexOf(name);
  return index < 0 ? null : fields[index + 1] ?? null;
}

export function parseAnalysisInfo(line, fen) {
  if (!line.startsWith("info ")) return null;
  const fields = line.trim().split(/\s+/);
  const depth = Number(fieldValue(fields, "depth"));
  const multipv = Number(fieldValue(fields, "multipv") ?? 1);
  const nodes = Number(fieldValue(fields, "nodes") ?? 0);
  const scoreIndex = fields.indexOf("score");
  if (!Number.isFinite(depth) || scoreIndex < 0) return null;

  const scoreType = fields[scoreIndex + 1];
  const rawScore = Number(fields[scoreIndex + 2]);
  if (!["cp", "mate"].includes(scoreType) || !Number.isFinite(rawScore)) return null;
  const whitePerspective = fen.split(/\s+/)[1] === "w" ? 1 : -1;
  const pvIndex = fields.indexOf("pv");

  return {
    depth,
    multipv: Number.isFinite(multipv) ? multipv : 1,
    nodes: Number.isFinite(nodes) ? nodes : 0,
    score: {
      kind: scoreType,
      value: scoreType === "cp" ? (rawScore / 100) * whitePerspective : rawScore * whitePerspective,
    },
    pv: pvIndex < 0 ? [] : fields.slice(pvIndex + 1),
  };
}

export function formatEvaluation(score) {
  if (!score) return "—";
  if (score.kind === "mate") {
    return `${score.value < 0 ? "-M" : "M"}${Math.abs(score.value)}`;
  }
  return `${score.value >= 0 ? "+" : ""}${score.value.toFixed(1)}`;
}

function parseBestMove(line) {
  const token = /^bestmove\s+(\S+)/.exec(line)?.[1];
  if (!token || token === "(none)" || token === "0000") return null;
  const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(token);
  if (!match) return null;
  return { from: match[1], to: match[2], ...(match[3] ? { promotion: match[3] } : {}) };
}

export class AnalysisClient {
  constructor({
    workerUrl,
    WorkerClass = Worker,
    depth = 18,
    multiPV = 3,
    onInfo = () => {},
    onComplete = () => {},
    onError = () => {},
  }) {
    if (!workerUrl) throw new Error("An analysis worker URL is required");
    this.setDepth(depth);
    this.multiPV = multiPV;
    this.onInfo = onInfo;
    this.onComplete = onComplete;
    this.onError = onError;
    this.worker = new WorkerClass(workerUrl);
    this.initialized = false;
    this.ready = false;
    this.waitingForReady = false;
    this.active = null;
    this.pending = null;
    this.requestId = 0;
    this.stopRequested = false;
    this.failed = false;

    this.worker.addEventListener("message", (event) => this.handleMessage(event.data));
    this.worker.addEventListener("error", (event) => {
      event.preventDefault();
      this.fail(event.message || "The analysis worker failed to load.");
    });
    this.worker.addEventListener("messageerror", () => {
      this.fail("The analysis worker sent an unreadable message.");
    });
    this.send("uci");
  }

  setDepth(depth) {
    if (!Number.isInteger(depth) || depth < 1 || depth > 30) {
      throw new RangeError("Analysis depth must be an integer from 1 to 30");
    }
    this.depth = depth;
  }

  analyze(fen, context) {
    if (this.failed) return;
    const id = ++this.requestId;
    this.pending = { id, fen, context, lines: new Map() };
    if (this.active && !this.stopRequested) {
      this.stopRequested = true;
      this.send("stop");
      return id;
    }
    this.pump();
    return id;
  }

  stop() {
    this.requestId += 1;
    this.pending = null;
    if (this.active && !this.stopRequested) {
      this.stopRequested = true;
      this.send("stop");
    }
  }

  handleMessage(data) {
    if (typeof data !== "string") return;
    const line = data.trim();
    if (line === "uciok") {
      this.initialized = true;
      this.waitingForReady = true;
      this.send(`setoption name MultiPV value ${this.multiPV}`);
      this.send("isready");
      return;
    }
    if (line === "readyok") {
      this.waitingForReady = false;
      this.ready = true;
      this.pump();
      return;
    }
    if (line.startsWith("info ") && this.active?.id === this.requestId) {
      const info = parseAnalysisInfo(line, this.active.fen);
      if (!info) return;
      this.active.lines.set(info.multipv, info);
      try {
        this.onInfo(this.sortedLines(this.active), this.active.context);
      } catch (error) {
        this.fail(`Could not update analysis results: ${error.message}`);
      }
      return;
    }
    if (!line.startsWith("bestmove ")) return;

    const completed = this.active;
    this.active = null;
    this.stopRequested = false;
    if (completed?.id === this.requestId) {
      try {
        this.onComplete(this.sortedLines(completed), completed.context, parseBestMove(line));
      } catch (error) {
        this.fail(`Could not finish analysis: ${error.message}`);
        return;
      }
    }
    this.pump();
  }

  sortedLines(search) {
    return [...search.lines.values()].sort((a, b) => a.multipv - b.multipv);
  }

  pump() {
    if (this.failed || !this.initialized || !this.ready || this.active || this.stopRequested || !this.pending) return;
    this.active = this.pending;
    this.pending = null;
    this.active.lines.clear();
    this.send(`position fen ${this.active.fen}`);
    this.send(`go depth ${this.depth}`);
  }

  send(command) {
    if (this.failed) return;
    try {
      this.worker.postMessage(command);
    } catch (error) {
      this.fail(`Could not send an analysis command: ${error.message}`);
    }
  }

  fail(message) {
    if (this.failed) return;
    this.failed = true;
    this.active = null;
    this.pending = null;
    this.worker.terminate();
    this.onError(message);
  }
}
