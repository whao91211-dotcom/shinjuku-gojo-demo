import type { AudioCueType, DomainVisualMode } from '../types';

type BrowserAudioContextConstructor = typeof AudioContext;

/**
 * Zero-asset procedural Web Audio synthesizer for 《会赢的：新宿决战》.
 * Synthesizes every cursed technique, domain shift, Mahoraga wheel ratchet,
 * Sukuna slash, and dramatic stinger purely via Web Audio nodes.
 */
export class CursedAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Ambient Shinjuku wind & city hum bus (vacuum-muted during Unlimited Void)
  private ambientGain: GainNode | null = null;
  private ambientFilter: BiquadFilterNode | null = null;
  private ambientNodes: AudioNode[] = [];
  private ambientStarted = false;

  // Continuous cosmic shimmer layer while inside Unlimited Void
  private voidBedGain: GainNode | null = null;
  private voidBedNodes: AudioNode[] = [];

  private muted = false;
  private masterVolume = 0.78;
  private lastCueTime = new Map<AudioCueType, number>();
  private domainMode: DomainVisualMode = 'SHINJUKU';

  /** Minimum ms interval between repeated triggers of rapid/charge cues. */
  private static readonly CUE_COOLDOWN_MS: Partial<Record<AudioCueType, number>> = {
    BLUE_CHARGE: 260,
    RED_CHARGE: 260,
    PURPLE_CHARGE: 320,
    INFINITY_BLOCK: 110,
    SLASH: 85,
    IMPACT: 70,
  };

  /**
   * Unlocks/resumes the AudioContext on the first user gesture.
   * Safe to call repeatedly.
   */
  public async unlock(): Promise<void> {
    if (!this.ctx) {
      const AudioCtor = this.getAudioContextConstructor();
      if (!AudioCtor) return;

      this.ctx = new AudioCtor();
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -12;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 8;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.16;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;

      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 2.5);
      this.initAmbientBed();
    }

    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        // Ignore browser autoplay rejection until next gesture
      }
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.masterVolume, now, 0.03);
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public setMasterVolume(volume: number): void {
    this.masterVolume = Math.max(0, Math.min(1, volume));
    if (this.ctx && this.masterGain && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.03);
    }
  }

  /**
   * Adjusts the continuous Shinjuku ambient wind/city noise vs Domain soundscape.
   */
  public setDomainAmbience(mode: DomainVisualMode): void {
    this.domainMode = mode;
    if (!this.ctx || !this.ambientFilter || !this.ambientGain) return;

    const now = this.ctx.currentTime;
    this.ambientFilter.frequency.cancelScheduledValues(now);
    this.ambientGain.gain.cancelScheduledValues(now);

    if (mode === 'UNLIMITED_VOID') {
      // Sudden low-pass vacuum mute of Shinjuku ambient noise
      this.ambientFilter.frequency.setTargetAtTime(85, now, 0.06);
      this.ambientGain.gain.setTargetAtTime(0.015, now, 0.07);
      this.startVoidBed();
    } else if (mode === 'MALEVOLENT_SHRINE') {
      this.stopVoidBed();
      this.ambientFilter.frequency.setTargetAtTime(620, now, 0.14);
      this.ambientGain.gain.setTargetAtTime(0.11, now, 0.14);
    } else if (mode === 'DOMAIN_CLASH') {
      this.stopVoidBed();
      this.ambientFilter.frequency.setTargetAtTime(980, now, 0.1);
      this.ambientGain.gain.setTargetAtTime(0.1, now, 0.1);
    } else {
      this.stopVoidBed();
      this.ambientFilter.frequency.setTargetAtTime(420, now, 0.25);
      this.ambientGain.gain.setTargetAtTime(0.065, now, 0.25);
    }
  }

  /**
   * Plays a procedural audio cue matching `AudioCueType`.
   */
  public play(cue: AudioCueType, intensity = 1): void {
    if (this.muted) return;
    if (!this.ctx || !this.compressor) {
      // Attempt lazy unlock if already inside a gesture handler
      void this.unlock();
      if (!this.ctx || !this.compressor) return;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }

    const nowMs = performance.now();
    const minInterval = CursedAudioEngine.CUE_COOLDOWN_MS[cue] ?? 0;
    const prevMs = this.lastCueTime.get(cue) ?? -Infinity;
    if (minInterval > 0 && nowMs - prevMs < minInterval) {
      return;
    }
    this.lastCueTime.set(cue, nowMs);

    const gainScale = Math.max(0.2, Math.min(1.6, intensity));
    const t = this.ctx.currentTime;

    switch (cue) {
      case 'BLUE_CHARGE':
        this.playBlueCharge(t, gainScale);
        break;
      case 'BLUE_CAST':
        this.playBlueCast(t, gainScale);
        break;
      case 'RED_CHARGE':
        this.playRedCharge(t, gainScale);
        break;
      case 'RED_CAST':
        this.playRedCast(t, gainScale);
        break;
      case 'PURPLE_CHARGE':
        this.playPurpleCharge(t, gainScale);
        break;
      case 'PURPLE_FIRE':
        this.playPurpleFire(t, gainScale);
        break;
      case 'INFINITY_BLOCK':
        this.playInfinityBlock(t, gainScale);
        break;
      case 'DASH':
        this.playDash(t, gainScale);
        break;
      case 'DOMAIN_VOID':
        this.playDomainVoid(t, gainScale);
        break;
      case 'DOMAIN_SHRINE':
        this.playDomainShrine(t, gainScale);
        break;
      case 'DOMAIN_CLASH':
        this.playDomainClash(t, gainScale);
        break;
      case 'WHEEL_TURN':
        this.playWheelTurn(t, gainScale);
        break;
      case 'SLASH':
        this.playSlash(t, gainScale);
        break;
      case 'WORLD_SLASH_CHANT':
        this.playWorldSlashChant(t, gainScale);
        break;
      case 'WORLD_SLASH_CUT':
        this.playWorldSlashCut(t, gainScale);
        break;
      case 'IMPACT':
        this.playImpact(t, gainScale);
        break;
      case 'VICTORY':
        this.playVictory(t, gainScale);
        break;
      case 'DEFEAT':
        this.playDefeat(t, gainScale);
        break;
    }
  }

  public dispose(): void {
    this.stopVoidBed();
    for (const node of this.ambientNodes) {
      try {
        if ('stop' in node && typeof (node as AudioScheduledSourceNode).stop === 'function') {
          (node as AudioScheduledSourceNode).stop();
        }
        node.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.ambientNodes = [];
    this.ambientStarted = false;

    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
    this.masterGain = null;
    this.compressor = null;
    this.noiseBuffer = null;
  }

  // ---------------------------------------------------------------------------
  // Individual Procedural Cue Synthesizers
  // ---------------------------------------------------------------------------

  /** Deep sub-bass sine + downward swept bandpass noise (vacuum pull). */
  private playBlueCharge(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(108, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.34);

    oscGain.gain.setValueAtTime(0.001, t);
    oscGain.gain.linearRampToValueAtTime(0.26 * scale, t + 0.08);
    oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    osc.connect(oscGain).connect(out);
    osc.start(t);
    osc.stop(t + 0.4);

    // Vacuum air intake noise swept downward
    const noise = this.createNoiseSource(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 3.2;
    bp.frequency.setValueAtTime(1600, t);
    bp.frequency.exponentialRampToValueAtTime(220, t + 0.35);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.001, t);
    nGain.gain.linearRampToValueAtTime(0.18 * scale, t + 0.14);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.38);

    noise.connect(bp).connect(nGain).connect(out);
    noise.start(t);
    noise.stop(t + 0.4);
  }

  /** Heavy gravitational implosion + swirling low-end pull. */
  private playBlueCast(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    // Deep sub-bass drop with LFO gravitational wobble
    const sub = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const subGain = ctx.createGain();

    sub.type = 'sine';
    sub.frequency.setValueAtTime(135, t);
    sub.frequency.exponentialRampToValueAtTime(36, t + 0.72);

    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(11, t);
    lfoGain.gain.setValueAtTime(14, t);
    lfo.connect(lfoGain).connect(sub.frequency);

    subGain.gain.setValueAtTime(0.001, t);
    subGain.gain.linearRampToValueAtTime(0.42 * scale, t + 0.05);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.85);

    sub.connect(subGain).connect(out);
    lfo.start(t);
    sub.start(t);
    lfo.stop(t + 0.88);
    sub.stop(t + 0.88);

    // Downward vacuum vortex noise
    const noise = this.createNoiseSource(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 4.5;
    filter.frequency.setValueAtTime(2400, t);
    filter.frequency.exponentialRampToValueAtTime(160, t + 0.75);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.001, t);
    nGain.gain.linearRampToValueAtTime(0.32 * scale, t + 0.09);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.82);

    noise.connect(filter).connect(nGain).connect(out);
    noise.start(t);
    noise.stop(t + 0.85);
  }

  /** Rising resonant crimson whine. */
  private playRedCharge(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(340, t);
    osc1.frequency.exponentialRampToValueAtTime(1480, t + 0.34);
    osc2.frequency.setValueAtTime(685, t);
    osc2.frequency.exponentialRampToValueAtTime(2960, t + 0.34);

    filter.type = 'bandpass';
    filter.Q.value = 6;
    filter.frequency.setValueAtTime(520, t);
    filter.frequency.exponentialRampToValueAtTime(2200, t + 0.34);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.22 * scale, t + 0.24);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.38);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain).connect(out);

    osc1.start(t);
    osc2.start(t);
    osc1.stop(t + 0.4);
    osc2.stop(t + 0.4);
  }

  /** High-energy snap + punchy transient low-end repulsion blast. */
  private playRedCast(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    // Punchy low-end cannon transient
    const kick = ctx.createOscillator();
    const kickGain = ctx.createGain();
    kick.type = 'sine';
    kick.frequency.setValueAtTime(220, t);
    kick.frequency.exponentialRampToValueAtTime(34, t + 0.28);

    kickGain.gain.setValueAtTime(0.65 * scale, t);
    kickGain.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
    kick.connect(kickGain).connect(out);
    kick.start(t);
    kick.stop(t + 0.58);

    // High resonant shockwave snap
    const snap = ctx.createOscillator();
    const snapGain = ctx.createGain();
    snap.type = 'sawtooth';
    snap.frequency.setValueAtTime(1850, t);
    snap.frequency.exponentialRampToValueAtTime(180, t + 0.22);
    snapGain.gain.setValueAtTime(0.24 * scale, t);
    snapGain.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
    snap.connect(snapGain).connect(out);
    snap.start(t);
    snap.stop(t + 0.28);

    // Explosive broadband blast burst
    const noise = this.createNoiseSource(ctx);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(5200, t);
    lp.frequency.exponentialRampToValueAtTime(260, t + 0.52);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.45 * scale, t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.56);

    noise.connect(lp).connect(nGain).connect(out);
    noise.start(t);
    noise.stop(t + 0.58);
  }

  /** Harmonic duality resonance (Blue sub-fifth + Red high overtone pulling together). */
  private playPurpleCharge(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    const blueOsc = ctx.createOscillator();
    const redOsc = ctx.createOscillator();
    const harmOsc = ctx.createOscillator();
    const gain = ctx.createGain();

    blueOsc.type = 'sine';
    redOsc.type = 'triangle';
    harmOsc.type = 'sine';

    // Converging pitch tension toward a luminous resonant fifth
    blueOsc.frequency.setValueAtTime(82, t);
    blueOsc.frequency.exponentialRampToValueAtTime(110, t + 0.42);
    redOsc.frequency.setValueAtTime(520, t);
    redOsc.frequency.exponentialRampToValueAtTime(330, t + 0.42);
    harmOsc.frequency.setValueAtTime(660, t);
    harmOsc.frequency.exponentialRampToValueAtTime(880, t + 0.42);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.24 * scale, t + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.46);

    blueOsc.connect(gain);
    redOsc.connect(gain);
    harmOsc.connect(gain);
    gain.connect(out);

    blueOsc.start(t);
    redOsc.start(t);
    harmOsc.start(t);
    blueOsc.stop(t + 0.48);
    redOsc.stop(t + 0.48);
    harmOsc.stop(t + 0.48);
  }

  /** Massive reality-tearing Hollow Purple annihilation roar. */
  private playPurpleFire(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    // 1. Brief vacuum inhalation silence dip -> massive sub-bass detonation
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(160, t + 0.04);
    sub.frequency.exponentialRampToValueAtTime(26, t + 1.15);

    subGain.gain.setValueAtTime(0.001, t);
    subGain.gain.linearRampToValueAtTime(0.72 * scale, t + 0.06);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 1.45);
    sub.connect(subGain).connect(out);
    sub.start(t);
    sub.stop(t + 1.5);

    // 2. Distorted reality-rending harmonic beam (detuned saw pair through waveshaper)
    const shaper = this.createDistortion(ctx, 42);
    const beamFilter = ctx.createBiquadFilter();
    beamFilter.type = 'bandpass';
    beamFilter.Q.value = 1.6;
    beamFilter.frequency.setValueAtTime(2600, t + 0.04);
    beamFilter.frequency.exponentialRampToValueAtTime(240, t + 1.35);

    const beamGain = ctx.createGain();
    beamGain.gain.setValueAtTime(0.001, t);
    beamGain.gain.linearRampToValueAtTime(0.32 * scale, t + 0.08);
    beamGain.gain.exponentialRampToValueAtTime(0.001, t + 1.42);

    const freqs = [110, 165, 221.5, 443];
    for (const f of freqs) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f * 1.4, t + 0.04);
      o.frequency.exponentialRampToValueAtTime(f * 0.65, t + 1.35);
      o.connect(shaper);
      o.start(t + 0.03);
      o.stop(t + 1.45);
    }
    shaper.connect(beamFilter).connect(beamGain).connect(out);

    // 3. Roaring filtered noise tail
    const noise = this.createNoiseSource(ctx);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(6800, t + 0.04);
    lp.frequency.exponentialRampToValueAtTime(190, t + 1.55);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.001, t);
    nGain.gain.linearRampToValueAtTime(0.48 * scale, t + 0.07);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 1.6);

    noise.connect(lp).connect(nGain).connect(out);
    noise.start(t);
    noise.stop(t + 1.62);
  }

  /** Crystalline spatial shimmer + pitched deflection chime. */
  private playInfinityBlock(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    const notes = [1174.66, 1760.0, 2349.32, 3135.96];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx % 2 === 0 ? 'sine' : 'triangle';
      const onset = t + idx * 0.018;
      osc.frequency.setValueAtTime(freq, onset);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.04, onset + 0.24);

      gain.gain.setValueAtTime(0.001, onset);
      gain.gain.linearRampToValueAtTime((0.16 / (idx + 1)) * scale, onset + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, onset + 0.34);

      osc.connect(gain).connect(out);
      osc.start(onset);
      osc.stop(onset + 0.36);
    });

    // Subtle spatial high-pass air freeze
    const noise = this.createNoiseSource(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(4200, t);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.12 * scale, t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);

    noise.connect(hp).connect(nGain).connect(out);
    noise.start(t);
    noise.stop(t + 0.22);
  }

  /** Crisp supersonic teleport whoosh. */
  private playDash(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    const noise = this.createNoiseSource(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.4;
    bp.frequency.setValueAtTime(360, t);
    bp.frequency.exponentialRampToValueAtTime(3400, t + 0.09);
    bp.frequency.exponentialRampToValueAtTime(480, t + 0.24);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.001, t);
    nGain.gain.linearRampToValueAtTime(0.35 * scale, t + 0.05);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.26);

    noise.connect(bp).connect(nGain).connect(out);
    noise.start(t);
    noise.stop(t + 0.28);

    // Spatial snap pitch drop
    const snap = ctx.createOscillator();
    const sGain = ctx.createGain();
    snap.type = 'sine';
    snap.frequency.setValueAtTime(920, t);
    snap.frequency.exponentialRampToValueAtTime(140, t + 0.14);
    sGain.gain.setValueAtTime(0.18 * scale, t);
    sGain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    snap.connect(sGain).connect(out);
    snap.start(t);
    snap.stop(t + 0.18);
  }

  /**
   * Unlimited Void: sudden low-pass vacuum mute of ambient noise +
   * ethereal cosmic fifth chord & soft white-noise shimmer.
   */
  private playDomainVoid(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    // Immediately vacuum-mute ambient bed
    this.setDomainAmbience('UNLIMITED_VOID');

    // Deep singularity thump at onset
    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(90, t);
    thump.frequency.exponentialRampToValueAtTime(28, t + 0.55);
    thumpGain.gain.setValueAtTime(0.45 * scale, t);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    thump.connect(thumpGain).connect(out);
    thump.start(t);
    thump.stop(t + 0.75);

    // Ethereal cosmic open-fifth chord (D4, A4, E5, A5, F#6 shimmer)
    const chord = [293.66, 440.0, 659.25, 880.0, 1479.98];
    chord.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx < 2 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, t + 0.12);
      osc.detune.setValueAtTime((idx - 2) * 4, t + 0.12);

      gain.gain.setValueAtTime(0.001, t + 0.1);
      gain.gain.linearRampToValueAtTime((0.12 / Math.sqrt(idx + 1)) * scale, t + 0.55);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 2.7);

      osc.connect(gain).connect(out);
      osc.start(t + 0.1);
      osc.stop(t + 2.75);
    });

    // Soft white-noise cosmic shimmer
    const noise = this.createNoiseSource(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3600, t + 0.15);
    bp.Q.value = 1.4;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.001, t + 0.12);
    nGain.gain.linearRampToValueAtTime(0.09 * scale, t + 0.6);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 2.5);

    noise.connect(bp).connect(nGain).connect(out);
    noise.start(t + 0.12);
    noise.stop(t + 2.55);
  }

  /** Malevolent Shrine: ominous temple bell + distorted metallic slash chorus + taiko pulse. */
  private playDomainShrine(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    // 1. Ominous bronze Buddhist temple bell (inharmonic partials)
    const bellPartials = [110, 218.5, 297.2, 412.8, 594.0];
    bellPartials.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime((0.24 / (i + 1)) * scale, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 2.3 - i * 0.25);
      osc.connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 2.35);
    });

    // 2. Rhythmic taiko war drum pulse (3 heavy hits)
    for (let i = 0; i < 3; i++) {
      const hitT = t + i * 0.36;
      this.triggerTaikoHit(hitT, (0.5 - i * 0.06) * scale);
    }

    // 3. Distorted metallic slash chorus
    for (let i = 0; i < 4; i++) {
      this.playSlash(t + 0.18 + i * 0.14, 0.55 * scale);
    }
  }

  /** Domain Clash: opposing cosmic chime + shrine taiko rumble & spatial tearing tension. */
  private playDomainClash(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    this.triggerTaikoHit(t, 0.52 * scale);
    this.triggerTaikoHit(t + 0.42, 0.44 * scale);

    // Metallic tension choir + high crystalline fifth clashing
    const clashFreqs = [92.5, 130.81, 440, 622.25, 1318.5];
    clashFreqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx < 2 ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.linearRampToValueAtTime(freq * (idx % 2 === 0 ? 1.03 : 0.97), t + 1.5);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1900, t);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.11 * scale, t + 0.18);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 1.65);

      osc.connect(lp).connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 1.7);
    });
  }

  /** Mahoraga Wheel turn: heavy metallic ratchet click + resonant bronze chime. */
  private playWheelTurn(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    // 1. Heavy metallic mechanical ratchet click (two crisp transients)
    [0, 0.045].forEach((offset, idx) => {
      const noise = this.createNoiseSource(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(idx === 0 ? 1850 : 1220, t + offset);
      bp.Q.value = 5.5;

      const g = ctx.createGain();
      g.gain.setValueAtTime((idx === 0 ? 0.34 : 0.42) * scale, t + offset);
      g.gain.exponentialRampToValueAtTime(0.001, t + offset + 0.065);

      noise.connect(bp).connect(g).connect(out);
      noise.start(t + offset);
      noise.stop(t + offset + 0.075);
    });

    // 2. Deep resonant bronze Dharmachakra chime
    const partials = [246.94, 493.88, 661.2, 932.33];
    partials.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t + 0.04);
      gain.gain.setValueAtTime((0.2 / (idx + 1)) * scale, t + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 1.35 - idx * 0.2);
      osc.connect(gain).connect(out);
      osc.start(t + 0.04);
      osc.stop(t + 1.4);
    });
  }

  /** Razor metallic Dismantle / Cleave tear. */
  private playSlash(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    // High-frequency metallic blade zip
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(2900, t);
    osc.frequency.exponentialRampToValueAtTime(420, t + 0.14);

    oscGain.gain.setValueAtTime(0.18 * scale, t);
    oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(oscGain).connect(out);
    osc.start(t);
    osc.stop(t + 0.18);

    // Filtered razor air tear
    const noise = this.createNoiseSource(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.Q.value = 3.5;
    hp.frequency.setValueAtTime(4600, t);
    hp.frequency.exponentialRampToValueAtTime(1100, t + 0.15);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.32 * scale, t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);

    noise.connect(hp).connect(nGain).connect(out);
    noise.start(t);
    noise.stop(t + 0.2);
  }

  /** Dread-inducing resonant chime + low ominous drone for World Slash chant words. */
  private playWorldSlashChant(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    this.triggerTaikoHit(t, 0.44 * scale);

    // Unsettling tritone metallic resonance
    const freqs = [146.83, 207.65, 622.25];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 0.96, t + 0.6);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1400, t);

      gain.gain.setValueAtTime((0.18 / (idx + 1)) * scale, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.65);

      osc.connect(lp).connect(gain).connect(out);
      osc.start(t);
      osc.stop(t + 0.68);
    });
  }

  /** World Cutting Slash: space-rending bass drop + dimensional glass-metal tear. */
  private playWorldSlashCut(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    // Deep space-rending sub drop
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(190, t);
    sub.frequency.exponentialRampToValueAtTime(22, t + 0.9);
    subGain.gain.setValueAtTime(0.74 * scale, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 1.05);
    sub.connect(subGain).connect(out);
    sub.start(t);
    sub.stop(t + 1.08);

    // Distorted razor rip
    const shaper = this.createDistortion(ctx, 55);
    const tear = ctx.createOscillator();
    const tearGain = ctx.createGain();
    tear.type = 'sawtooth';
    tear.frequency.setValueAtTime(3600, t);
    tear.frequency.exponentialRampToValueAtTime(110, t + 0.42);
    tearGain.gain.setValueAtTime(0.32 * scale, t);
    tearGain.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    tear.connect(shaper).connect(tearGain).connect(out);
    tear.start(t);
    tear.stop(t + 0.52);

    // Broadband crack
    const noise = this.createNoiseSource(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(900, t);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.45 * scale, t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.48);
    noise.connect(hp).connect(nGain).connect(out);
    noise.start(t);
    noise.stop(t + 0.5);
  }

  /** Heavy anime impact thud + debris crunch. */
  private playImpact(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(32, t + 0.24);
    g.gain.setValueAtTime(0.55 * scale, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
    osc.connect(g).connect(out);
    osc.start(t);
    osc.stop(t + 0.36);

    const noise = this.createNoiseSource(ctx);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1900, t);
    lp.frequency.exponentialRampToValueAtTime(280, t + 0.28);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.3 * scale, t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    noise.connect(lp).connect(nGain).connect(out);
    noise.start(t);
    noise.stop(t + 0.32);
  }

  /** Triumphant ethereal Six Eyes victory stinger ("Nah, I'd win"). */
  private playVictory(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    const arpeggio = [261.63, 392.0, 523.25, 659.25, 783.99, 1046.5];
    arpeggio.forEach((freq, idx) => {
      const onset = t + idx * 0.085;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx < 2 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, onset);

      gain.gain.setValueAtTime(0.001, onset);
      gain.gain.linearRampToValueAtTime(0.18 * scale, onset + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, onset + 2.2);

      osc.connect(gain).connect(out);
      osc.start(onset);
      osc.stop(onset + 2.25);
    });
  }

  /** Dramatic melancholic minor descent stinger (236 Airport defeat). */
  private playDefeat(t: number, scale: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    const chord = [220.0, 261.63, 311.13, 415.3];
    chord.forEach((freq, idx) => {
      const onset = t + idx * 0.11;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, onset);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.94, onset + 1.9);

      gain.gain.setValueAtTime(0.001, onset);
      gain.gain.linearRampToValueAtTime(0.15 * scale, onset + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, onset + 2.1);

      osc.connect(gain).connect(out);
      osc.start(onset);
      osc.stop(onset + 2.15);
    });
  }

  // ---------------------------------------------------------------------------
  // Internal Helpers & Continuous Ambience Beds
  // ---------------------------------------------------------------------------

  private triggerTaikoHit(t: number, gainPeak: number): void {
    const ctx = this.ctx!;
    const out = this.compressor!;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.26);

    g.gain.setValueAtTime(gainPeak, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
    osc.connect(g).connect(out);
    osc.start(t);
    osc.stop(t + 0.45);
  }

  private initAmbientBed(): void {
    if (!this.ctx || !this.compressor || !this.noiseBuffer || this.ambientStarted) return;
    this.ambientStarted = true;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    filter.Q.value = 0.8;

    const gain = this.ctx.createGain();
    gain.gain.value = 0.055;

    noise.connect(filter).connect(gain).connect(this.compressor);
    noise.start();

    this.ambientFilter = filter;
    this.ambientGain = gain;
    this.ambientNodes = [noise, filter, gain];

    // Apply current domain mode if it changed before unlock
    if (this.domainMode !== 'SHINJUKU') {
      this.setDomainAmbience(this.domainMode);
    }
  }

  private startVoidBed(): void {
    if (!this.ctx || !this.compressor || this.voidBedGain) return;
    const t = this.ctx.currentTime;

    const bedGain = this.ctx.createGain();
    bedGain.gain.setValueAtTime(0.001, t);
    bedGain.gain.linearRampToValueAtTime(0.055, t + 0.5);
    bedGain.connect(this.compressor);

    const nodes: AudioNode[] = [bedGain];
    const droneFreqs = [293.66, 440.0];
    for (const f of droneFreqs) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      osc.connect(bedGain);
      osc.start(t);
      nodes.push(osc);
    }

    this.voidBedGain = bedGain;
    this.voidBedNodes = nodes;
  }

  private stopVoidBed(): void {
    if (!this.ctx || !this.voidBedGain) return;
    const t = this.ctx.currentTime;
    const oldGain = this.voidBedGain;
    const oldNodes = this.voidBedNodes;
    this.voidBedGain = null;
    this.voidBedNodes = [];

    oldGain.gain.cancelScheduledValues(t);
    oldGain.gain.setTargetAtTime(0.0001, t, 0.12);
    window.setTimeout(() => {
      for (const n of oldNodes) {
        try {
          if ('stop' in n && typeof (n as AudioScheduledSourceNode).stop === 'function') {
            (n as AudioScheduledSourceNode).stop();
          }
          n.disconnect();
        } catch {
          // Ignore cleanup errors
        }
      }
    }, 450);
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createNoiseSource(ctx: AudioContext): AudioBufferSourceNode {
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer ?? this.createNoiseBuffer(ctx, 1.5);
    src.loop = true;
    return src;
  }

  private createDistortion(ctx: AudioContext, amount: number): WaveShaperNode {
    const shaper = ctx.createWaveShaper();
    const samples = 256;
    const curve = new Float32Array(samples);
    const k = Math.max(1, amount);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
    }
    shaper.curve = curve;
    shaper.oversample = '2x';
    return shaper;
  }

  private getAudioContextConstructor(): BrowserAudioContextConstructor | null {
    const w = window as unknown as {
      AudioContext?: BrowserAudioContextConstructor;
      webkitAudioContext?: BrowserAudioContextConstructor;
    };
    return w.AudioContext ?? w.webkitAudioContext ?? null;
  }
}
