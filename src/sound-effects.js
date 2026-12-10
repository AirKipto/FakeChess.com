const cues = {
  move: [{ frequency: 420, duration: 0.065, volume: 0.09 }],
  capture: [
    { frequency: 290, duration: 0.09, volume: 0.11, wave: "triangle" },
    { frequency: 190, duration: 0.11, volume: 0.07, delay: 0.035 },
  ],
  check: [
    { frequency: 660, duration: 0.11, volume: 0.09, wave: "triangle" },
    { frequency: 490, duration: 0.12, volume: 0.07, delay: 0.08 },
  ],
  castle: [
    { frequency: 370, duration: 0.075, volume: 0.08 },
    { frequency: 550, duration: 0.09, volume: 0.08, delay: 0.075 },
  ],
  promote: [
    { frequency: 500, duration: 0.1, volume: 0.08 },
    { frequency: 660, duration: 0.11, volume: 0.08, delay: 0.08 },
    { frequency: 880, duration: 0.15, volume: 0.075, delay: 0.16 },
  ],
  "game-start": [
    { frequency: 392, duration: 0.11, volume: 0.07 },
    { frequency: 523, duration: 0.15, volume: 0.07, delay: 0.1 },
  ],
  victory: [
    { frequency: 523, duration: 0.16, volume: 0.085 },
    { frequency: 659, duration: 0.16, volume: 0.085, delay: 0.12 },
    { frequency: 784, duration: 0.25, volume: 0.085, delay: 0.24 },
  ],
  defeat: [
    { frequency: 392, duration: 0.17, volume: 0.075 },
    { frequency: 330, duration: 0.19, volume: 0.075, delay: 0.13 },
    { frequency: 262, duration: 0.25, volume: 0.075, delay: 0.26 },
  ],
};

export class SoundEffects {
  constructor() {
    this.muted = false;
    this.context = null;
    this.master = null;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master && this.context) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.8, this.context.currentTime, 0.02);
    }
    return this.muted;
  }

  play(name) {
    if (this.muted || !cues[name]) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;

    this.context ??= new AudioContext();
    if (!this.master) {
      this.master = this.context.createGain();
      this.master.gain.value = 0.8;
      this.master.connect(this.context.destination);
    }

    const schedule = () => this.scheduleCue(cues[name]);
    if (this.context.state === "suspended") {
      void this.context.resume().then(schedule).catch((error) => {
        console.warn("Chess audio could not resume:", error);
      });
    } else {
      schedule();
    }
  }

  scheduleCue(notes) {
    const now = this.context.currentTime;
    for (const note of notes) {
      const start = now + (note.delay ?? 0);
      const oscillator = this.context.createOscillator();
      const envelope = this.context.createGain();
      oscillator.type = note.wave ?? "sine";
      oscillator.frequency.setValueAtTime(note.frequency, start);
      envelope.gain.setValueAtTime(0.0001, start);
      envelope.gain.exponentialRampToValueAtTime(note.volume, start + 0.012);
      envelope.gain.exponentialRampToValueAtTime(0.0001, start + note.duration);
      oscillator.connect(envelope);
      envelope.connect(this.master);
      oscillator.start(start);
      oscillator.stop(start + note.duration + 0.01);
    }
  }
}
