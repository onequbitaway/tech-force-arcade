import type { DrivingGame, GameEvent } from './engine';

export class MotorAudio {
  muted = true;
  private context: AudioContext | null = null;
  private motor: OscillatorNode | null = null;
  private motorGain: GainNode | null = null;
  private output: GainNode | null = null;

  constructor() {
    try { this.muted = localStorage.getItem('treasury_run_muted') !== 'false'; } catch { /* Optional preference. */ }
  }

  async unlock() {
    if (this.muted) return;
    try {
      if (!this.context) {
        const context = new AudioContext();
        this.context = context;
        this.output = context.createGain(); this.output.gain.value = 0.3; this.output.connect(context.destination);
        const filter = context.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 430;
        this.motorGain = context.createGain(); this.motorGain.gain.value = 0;
        this.motor = context.createOscillator(); this.motor.type = 'sawtooth'; this.motor.frequency.value = 45;
        this.motor.connect(filter); filter.connect(this.motorGain); this.motorGain.connect(this.output); this.motor.start();
      }
      if (this.context.state === 'suspended') await this.context.resume();
    } catch { /* Browsers without an audio output can still run the game. */ }
  }

  toggle() {
    this.muted = !this.muted;
    try { localStorage.setItem('treasury_run_muted', String(this.muted)); } catch { /* Optional preference. */ }
    if (this.output && this.context) this.output.gain.setTargetAtTime(this.muted ? 0 : 0.3, this.context.currentTime, 0.04);
    void this.unlock();
  }

  update(game: DrivingGame) {
    if (!this.context || !this.motor || !this.motorGain) return;
    const now = this.context.currentTime, active = game.phase === 'driving' && !this.muted;
    const gearRatio = (game.speed % 12) / 12;
    this.motor.frequency.setTargetAtTime(42 + gearRatio * 48 + game.speed * 0.7 + (game.boosting ? 18 : 0), now, 0.08);
    this.motorGain.gain.setTargetAtTime(active ? 0.035 + game.speed / 76 * 0.06 : 0, now, 0.08);
  }

  play(event: GameEvent) {
    if (!this.context || !this.output || this.muted || this.context.state !== 'running') return;
    const tones: Record<GameEvent['type'], number[]> = {
      bond: [880, 1320], collision: [100, 65], drop: [523, 659, 784], dispatch: [659, 784],
      countdown: [440], go: [880], finish: [523, 659, 784, 1047], recovered: [330, 440], landed: [130, 98], smash: [160, 90],
    };
    const notes = tones[event.type], context = this.context;
    const oscillator = context.createOscillator(), gain = context.createGain();
    oscillator.type = 'triangle'; oscillator.connect(gain); gain.connect(this.output);
    const start = context.currentTime, duration = notes.length * 0.105;
    notes.forEach((frequency, i) => oscillator.frequency.setValueAtTime(frequency, start + i * 0.105));
    gain.gain.setValueAtTime(0.12, start); gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    oscillator.start(start); oscillator.stop(start + duration + 0.02);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
  }

  dispose() {
    this.motor?.stop(); this.motor?.disconnect(); this.motorGain?.disconnect(); this.output?.disconnect();
    void this.context?.close(); this.context = null;
  }
}
