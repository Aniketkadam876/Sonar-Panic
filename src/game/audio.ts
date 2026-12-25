/**
 * Procedural Web Audio synthesizer for SONAR PANIC.
 * Zero external audio files — every sound is synthesized live.
 */
export class SonarAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;
  private unlocked = false;

  // Continuous tension hum nodes
  private tensionOscA: OscillatorNode | null = null;
  private tensionOscB: OscillatorNode | null = null;
  private tensionFilter: BiquadFilterNode | null = null;
  private tensionGain: GainNode | null = null;

  // Continuous hunter glitch siren nodes
  private hunterOsc: OscillatorNode | null = null;
  private hunterLfo: OscillatorNode | null = null;
  private hunterLfoGain: GainNode | null = null;
  private hunterGain: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;

  constructor() {
    try {
      const saved = localStorage.getItem('sonar_panic_muted');
      if (saved === '1') this.muted = true;
    } catch {
      // ignore storage errors
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    try {
      localStorage.setItem('sonar_panic_muted', mute ? '1' : '0');
    } catch {
      // ignore
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(mute ? 0 : 0.78, this.ctx.currentTime, 0.025);
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public unlock(): void {
    if (this.unlocked && this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.78;

      // Soft limiter compressor so loud chaos never clips harshly
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 12;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.14;

      master.connect(compressor);
      compressor.connect(ctx.destination);
      this.masterGain = master;

      // Pre-generate 1.5s white noise buffer for whooshes & shatter bursts
      const sampleRate = ctx.sampleRate;
      const len = Math.floor(sampleRate * 1.5);
      const buf = ctx.createBuffer(1, len, sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;

      // Persistent low tension hum graph
      const tFilter = ctx.createBiquadFilter();
      tFilter.type = 'lowpass';
      tFilter.frequency.value = 140;
      tFilter.Q.value = 4.5;

      const tGain = ctx.createGain();
      tGain.gain.value = 0;

      const tOscA = ctx.createOscillator();
      tOscA.type = 'sawtooth';
      tOscA.frequency.value = 55;

      const tOscB = ctx.createOscillator();
      tOscB.type = 'triangle';
      tOscB.frequency.value = 110.6;

      tOscA.connect(tFilter);
      tOscB.connect(tFilter);
      tFilter.connect(tGain);
      tGain.connect(master);
      tOscA.start();
      tOscB.start();

      this.tensionOscA = tOscA;
      this.tensionOscB = tOscB;
      this.tensionFilter = tFilter;
      this.tensionGain = tGain;

      // Persistent hunter siren graph
      const hOsc = ctx.createOscillator();
      hOsc.type = 'square';
      hOsc.frequency.value = 260;

      const hFilter = ctx.createBiquadFilter();
      hFilter.type = 'bandpass';
      hFilter.frequency.value = 700;
      hFilter.Q.value = 2.2;

      const hGain = ctx.createGain();
      hGain.gain.value = 0;

      const lfo = ctx.createOscillator();
      lfo.type = 'sawtooth';
      lfo.frequency.value = 9.5;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 160;
      lfo.connect(lfoGain);
      lfoGain.connect(hOsc.frequency);

      hOsc.connect(hFilter);
      hFilter.connect(hGain);
      hGain.connect(master);
      hOsc.start();
      lfo.start();

      this.hunterOsc = hOsc;
      this.hunterLfo = lfo;
      this.hunterLfoGain = lfoGain;
      this.hunterGain = hGain;

      this.unlocked = true;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
    } catch {
      // gracefully ignore audio initialization failure
    }
  }

  /**
   * Deep bass sonar ping with resonant metallic echo harmonic.
   * Pitch & punch vary across focus, normal, and emergency modes.
   */
  public playSonarPing(noiseRatio: number, mode: 'focus' | 'normal' | 'emergency' = 'normal'): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    const modePitch = mode === 'focus' ? 1.18 : mode === 'emergency' ? 0.78 : 1.0;
    const modeSubVol = mode === 'focus' ? 0.34 : mode === 'emergency' ? 0.72 : 0.55;
    const modeDecay = mode === 'focus' ? 0.28 : mode === 'emergency' ? 0.58 : 0.42;

    // 1. Sub-bass thump drop
    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime((165 + noiseRatio * 45) * modePitch, now);
    subOsc.frequency.exponentialRampToValueAtTime(38, now + modeDecay * 0.88);

    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(modeSubVol, now + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + modeDecay);

    subOsc.connect(subGain);
    subGain.connect(this.masterGain);
    subOsc.start(now);
    subOsc.stop(now + modeDecay + 0.05);

    // 2. Classic resonant sonar ping harmonic
    const pingFreq = (1040 + noiseRatio * 290) * modePitch;
    const pingOsc = this.ctx.createOscillator();
    const pingFilter = this.ctx.createBiquadFilter();
    const pingGain = this.ctx.createGain();

    pingOsc.type = mode === 'emergency' ? 'sawtooth' : 'triangle';
    pingOsc.frequency.setValueAtTime(pingFreq, now);
    pingOsc.frequency.exponentialRampToValueAtTime(pingFreq * 0.94, now + 0.52);

    pingFilter.type = 'bandpass';
    pingFilter.frequency.setValueAtTime(pingFreq, now);
    pingFilter.Q.value = mode === 'focus' ? 8.5 : 6.0;

    pingGain.gain.setValueAtTime(0.001, now);
    pingGain.gain.linearRampToValueAtTime(mode === 'emergency' ? 0.34 : 0.26, now + 0.006);
    pingGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.58);

    pingOsc.connect(pingFilter);
    pingFilter.connect(pingGain);
    pingGain.connect(this.masterGain);
    pingOsc.start(now);
    pingOsc.stop(now + 0.6);

    // 3. Subtle sonar echo bounce (0.14s later)
    const echoOsc = this.ctx.createOscillator();
    const echoGain = this.ctx.createGain();
    echoOsc.type = 'sine';
    echoOsc.frequency.setValueAtTime(pingFreq * 1.01, now + 0.14);
    echoGain.gain.setValueAtTime(0.0001, now + 0.14);
    echoGain.gain.linearRampToValueAtTime(0.085, now + 0.155);
    echoGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.55);

    echoOsc.connect(echoGain);
    echoGain.connect(this.masterGain);
    echoOsc.start(now + 0.14);
    echoOsc.stop(now + 0.57);
  }

  /** Crisp double warning chirp when Noise crosses 70% or 85% */
  public playNoiseWarning(imminent = false): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const count = imminent ? 3 : 2;
    const freq = imminent ? 920 : 620;
    for (let i = 0; i < count; i++) {
      const t = now + i * (imminent ? 0.06 : 0.08);
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = imminent ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq + i * 90, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(imminent ? 0.16 : 0.12, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.07);
    }
  }

  /** Bright metallic barrier shatter when Emergency Shield absorbs a collision */
  public playShieldBreak(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const freqs = [1240, 880, 520];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.035;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 0.42, t + 0.28);
      gain.gain.setValueAtTime(0.28, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.32);
    });
  }

  /** Uplifting chime when earning an extra Emergency Shield charge */
  public playShieldEarned(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [523.25, 783.99, 1046.5].forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.055;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.18, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.28);
    });
  }

  /**
   * Sharp whoosh + crisp electric chime on CLOSE CALL! +50
   */
  public playCloseCall(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // Bandpass noise whoosh sweep
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(420, now);
      filter.frequency.exponentialRampToValueAtTime(3400, now + 0.09);
      filter.frequency.exponentialRampToValueAtTime(650, now + 0.24);
      filter.Q.value = 3.2;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.42, now + 0.035);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.28);
    }

    // Crisp upward cyan reward chime
    const notes = [880, 1318.5];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      const t = now + idx * 0.045;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.18, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.25);
    });
  }

  /**
   * Dramatic glitch-alarm when the Red Hunter Drone spawns at 100% Noise!
   */
  public playHunterSpawn(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    for (let i = 0; i < 3; i++) {
      const t = now + i * 0.075;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220 + i * 110, t);
      osc.frequency.exponentialRampToValueAtTime(92, t + 0.07);
      gain.gain.setValueAtTime(0.28, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.08);
    }

    // Heavy bass drop warning
    const boom = this.ctx.createOscillator();
    const boomGain = this.ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(140, now);
    boom.frequency.exponentialRampToValueAtTime(32, now + 0.5);
    boomGain.gain.setValueAtTime(0.5, now);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    boom.connect(boomGain);
    boomGain.connect(this.masterGain);
    boom.start(now);
    boom.stop(now + 0.58);
  }

  /**
   * Satisfying power-down sweep when surviving the 4s Red Hunter chase.
   */
  public playHunterCleared(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(165, now + 0.32);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.36);
  }

  /**
   * Explosive neon shatter sound on crash.
   */
  public playCrashShatter(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. Sub-bass impact boom
    const boom = this.ctx.createOscillator();
    const boomGain = this.ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(150, now);
    boom.frequency.exponentialRampToValueAtTime(24, now + 0.62);
    boomGain.gain.setValueAtTime(0.75, now);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.68);
    boom.connect(boomGain);
    boomGain.connect(this.masterGain);
    boom.start(now);
    boom.stop(now + 0.72);

    // 2. Explosive crunch noise burst
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(5200, now);
      filter.frequency.exponentialRampToValueAtTime(220, now + 0.58);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.65, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.65);
    }

    // 3. Crystalline glass/neon shatter shards
    for (let i = 0; i < 8; i++) {
      const delay = i * 0.022 + Math.random() * 0.03;
      const t = now + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = i % 2 === 0 ? 'square' : 'sawtooth';
      const f = 1400 + Math.random() * 2400;
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * (0.35 + Math.random() * 0.25), t + 0.14);
      gain.gain.setValueAtTime(0.085, t);
      gain.gain.exponentialRampToValueAtTime(0.0005, t + 0.16);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.18);
    }
  }

  /**
   * Updates continuous tension hum & hunter siren in real time.
   */
  public updateAmbience(noiseRatio: number, hunterActive: boolean, playing: boolean): void {
    if (!this.ctx || !this.tensionGain || !this.tensionOscA || !this.tensionOscB || !this.tensionFilter || !this.hunterGain || !this.hunterOsc || !this.hunterLfo || !this.hunterLfoGain) {
      return;
    }
    const now = this.ctx.currentTime;

    if (!playing || this.muted) {
      this.tensionGain.gain.setTargetAtTime(0, now, 0.08);
      this.hunterGain.gain.setTargetAtTime(0, now, 0.05);
      return;
    }

    // Rising tension hum kicks in strongly above 35% noise
    const humIntensity = Math.max(0, (noiseRatio - 0.28) / 0.72);
    const targetHumGain = humIntensity * humIntensity * 0.14 + (hunterActive ? 0.08 : 0);
    this.tensionGain.gain.setTargetAtTime(targetHumGain, now, 0.06);
    this.tensionOscA.frequency.setTargetAtTime(52 + humIntensity * 58, now, 0.08);
    this.tensionOscB.frequency.setTargetAtTime(104.5 + humIntensity * 122, now, 0.08);
    this.tensionFilter.frequency.setTargetAtTime(140 + humIntensity * 950, now, 0.06);

    // Urgent hunter drone glitch siren
    if (hunterActive) {
      this.hunterGain.gain.setTargetAtTime(0.075, now, 0.04);
      this.hunterOsc.frequency.setTargetAtTime(280 + Math.sin(now * 28) * 45, now, 0.03);
      this.hunterLfo.frequency.setTargetAtTime(11.5, now, 0.05);
      this.hunterLfoGain.gain.setTargetAtTime(185, now, 0.05);
    } else {
      this.hunterGain.gain.setTargetAtTime(0, now, 0.06);
    }
  }
}
