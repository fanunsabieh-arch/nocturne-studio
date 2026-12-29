import * as Tone from 'tone';
import type {
  ChordSlot,
  DrumMode,
  RhythmPattern,
  SynthPreset,
} from '../../types/song';
import { getChordVoicing } from './chords';

interface EngineConfig {
  chords: ChordSlot[];
  bpm: number;
  transpose: number;
  preset: SynthPreset;
  pattern: RhythmPattern;
  drumMode: DrumMode;
}

type MonotonicVoiceKey = 'kick' | 'snare' | 'hat' | 'click' | 'audition';

class ChordAudioEngine {
  private initialized = false;
  private isPlaying = false;
  private repeatEventId: number | null = null;
  private stepCounter = 0;

  private limiter: Tone.Limiter | null = null;
  private masterGain: Tone.Gain | null = null;
  private warmthFilter: Tone.Filter | null = null;
  private reverb: Tone.Reverb | null = null;

  private epiano: Tone.PolySynth | null = null;
  private pluck: Tone.PolySynth | null = null;
  private padSynth: Tone.PolySynth | null = null;
  private bassSynth: Tone.PolySynth | null = null;
  private auditionSynth: Tone.PolySynth | null = null;

  private kick: Tone.MembraneSynth | null = null;
  private snare: Tone.NoiseSynth | null = null;
  private snareFilter: Tone.Filter | null = null;
  private hat: Tone.NoiseSynth | null = null;
  private hatFilter: Tone.Filter | null = null;
  private click: Tone.Synth | null = null;

  // Monotonic timestamp guards per monophonic voice so iOS AudioContext hiccups
  // or rapid clicks never trigger "Start time must be strictly greater than previous start time"
  private lastVoiceTime: Record<MonotonicVoiceKey, number> = {
    kick: -1,
    snare: -1,
    hat: -1,
    click: -1,
    audition: -1,
  };

  private config: EngineConfig = {
    chords: [],
    bpm: 100,
    transpose: 0,
    preset: 'epiano',
    pattern: 'groove',
    drumMode: 'off',
  };

  private activeChordListener: ((index: number) => void) | null = null;

  private nextSafeTime(key: MonotonicVoiceKey, requestedTime: number): number {
    const prev = this.lastVoiceTime[key];
    const nowFloor = Tone.now() + 0.001;
    const base = Math.max(requestedTime, nowFloor);
    const safe = prev >= 0 ? Math.max(base, prev + 0.0025) : base;
    this.lastVoiceTime[key] = safe;
    return safe;
  }

  private ensureAudioGraph(): void {
    if (this.initialized) return;

    this.limiter = new Tone.Limiter(-1).toDestination();
    this.masterGain = new Tone.Gain(0.84).connect(this.limiter);
    this.warmthFilter = new Tone.Filter({
      frequency: 4200,
      type: 'lowpass',
      rolloff: -12,
    }).connect(this.masterGain);

    this.reverb = new Tone.Reverb({
      decay: 2.3,
      preDelay: 0.015,
      wet: 0.24,
    }).connect(this.warmthFilter);

    // 1. Warm Electric Piano (Rhodes-inspired FM voice)
    this.epiano = new Tone.PolySynth(Tone.FMSynth, {
      harmonicity: 2,
      modulationIndex: 1.35,
      oscillator: { type: 'sine' },
      envelope: {
        attack: 0.012,
        decay: 0.45,
        sustain: 0.4,
        release: 1.3,
      },
      modulation: { type: 'sine' },
      modulationEnvelope: {
        attack: 0.008,
        decay: 0.28,
        sustain: 0.08,
        release: 0.45,
      },
    }).connect(this.reverb);
    this.epiano.volume.value = -7;

    // 2. Soft Acoustic Pluck
    this.pluck = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'triangle8' },
      envelope: {
        attack: 0.005,
        decay: 0.42,
        sustain: 0.14,
        release: 0.95,
      },
    }).connect(this.reverb);
    this.pluck.volume.value = -5;

    // 3. Ambient Warm Pad
    this.padSynth = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'fattriangle', count: 3, spread: 18 },
      envelope: {
        attack: 0.34,
        decay: 0.6,
        sustain: 0.78,
        release: 2.0,
      },
    }).connect(this.reverb);
    this.padSynth.volume.value = -10;

    // Warm supporting bass — PolySynth(MonoSynth) avoids monophonic start-time collisions
    this.bassSynth = new Tone.PolySynth(Tone.MonoSynth, {
      oscillator: { type: 'triangle' },
      filter: { Q: 1, type: 'lowpass', rolloff: -12 },
      filterEnvelope: {
        attack: 0.015,
        decay: 0.3,
        sustain: 0.4,
        release: 0.8,
        baseFrequency: 170,
        octaves: 2,
      },
      envelope: {
        attack: 0.012,
        decay: 0.35,
        sustain: 0.5,
        release: 0.9,
      },
    }).connect(this.warmthFilter);
    this.bassSynth.maxPolyphony = 4;
    this.bassSynth.volume.value = -9;

    // Dedicated polyphonic preview synth so clicking chord cards during loop playback never conflicts
    this.auditionSynth = new Tone.PolySynth(Tone.FMSynth, {
      harmonicity: 2,
      modulationIndex: 1.25,
      oscillator: { type: 'sine' },
      envelope: {
        attack: 0.01,
        decay: 0.4,
        sustain: 0.36,
        release: 1.1,
      },
      modulation: { type: 'sine' },
      modulationEnvelope: {
        attack: 0.008,
        decay: 0.25,
        sustain: 0.06,
        release: 0.4,
      },
    }).connect(this.reverb);
    this.auditionSynth.volume.value = -7;

    // Minimal drums & metronome (dry for rhythmic clarity)
    this.kick = new Tone.MembraneSynth({
      pitchDecay: 0.045,
      octaves: 4,
      envelope: { attack: 0.002, decay: 0.24, sustain: 0.01, release: 0.18 },
    }).connect(this.masterGain);
    this.kick.volume.value = -8;

    this.snareFilter = new Tone.Filter(1850, 'bandpass').connect(this.masterGain);
    this.snare = new Tone.NoiseSynth({
      noise: { type: 'pink' },
      envelope: { attack: 0.002, decay: 0.12, sustain: 0 },
    }).connect(this.snareFilter);
    this.snare.volume.value = -13;

    this.hatFilter = new Tone.Filter(7200, 'highpass').connect(this.masterGain);
    this.hat = new Tone.NoiseSynth({
      noise: { type: 'white' },
      envelope: { attack: 0.001, decay: 0.032, sustain: 0 },
    }).connect(this.hatFilter);
    this.hat.volume.value = -21;

    this.click = new Tone.Synth({
      oscillator: { type: 'sine' },
      envelope: { attack: 0.001, decay: 0.03, sustain: 0, release: 0.01 },
    }).connect(this.masterGain);
    this.click.volume.value = -12;

    this.initialized = true;
  }

  private getActiveSynth(): Tone.PolySynth | null {
    switch (this.config.preset) {
      case 'pluck':
        return this.pluck;
      case 'pad':
        return this.padSynth;
      case 'epiano':
      default:
        return this.epiano;
    }
  }

  private applyPresetMix(): void {
    if (!this.reverb || !this.warmthFilter) return;
    if (this.config.preset === 'pad') {
      this.reverb.wet.rampTo(0.4, 0.15);
      this.warmthFilter.frequency.rampTo(3200, 0.15);
    } else if (this.config.preset === 'pluck') {
      this.reverb.wet.rampTo(0.2, 0.15);
      this.warmthFilter.frequency.rampTo(5200, 0.15);
    } else {
      this.reverb.wet.rampTo(0.25, 0.15);
      this.warmthFilter.frequency.rampTo(4200, 0.15);
    }
  }

  public setOnActiveChordChange(cb: ((index: number) => void) | null): void {
    this.activeChordListener = cb;
  }

  public updateConfig(partial: Partial<EngineConfig>): void {
    this.config = { ...this.config, ...partial };
    if (partial.bpm !== undefined) {
      Tone.getTransport().bpm.value = Math.max(60, Math.min(180, partial.bpm));
    }
    if (partial.preset !== undefined && this.initialized) {
      this.applyPresetMix();
    }
  }

  public async auditionChord(slot: ChordSlot, transpose = this.config.transpose): Promise<void> {
    await Tone.start();
    this.ensureAudioGraph();
    this.applyPresetMix();

    const voicing = getChordVoicing(slot, transpose);
    const baseTime = this.nextSafeTime('audition', Tone.now() + 0.015);

    try {
      if (this.isPlaying) {
        // Use dedicated audition synth & skip bassSynth while loop playback is active to avoid any scheduling contention
        if (this.auditionSynth) {
          this.auditionSynth.triggerAttackRelease(voicing.upper, '4n', baseTime, 0.55);
        }
        return;
      }

      const synth = this.getActiveSynth();
      if (!synth) return;

      this.bassSynth?.triggerAttackRelease(voicing.bass, '2n', baseTime, 0.65);

      if (this.config.preset === 'pluck') {
        voicing.upper.forEach((note, idx) => {
          synth.triggerAttackRelease(note, '2n', baseTime + idx * 0.015, 0.62);
        });
      } else {
        synth.triggerAttackRelease(voicing.upper, '2n', baseTime, 0.58);
      }
    } catch (err) {
      console.warn('[chordAudioEngine] auditionChord skipped:', err);
    }
  }

  public async start(config?: Partial<EngineConfig>): Promise<void> {
    if (config) {
      this.updateConfig(config);
    }
    if (this.config.chords.length === 0) return;

    await Tone.start();
    this.ensureAudioGraph();
    this.applyPresetMix();

    const transport = Tone.getTransport();
    transport.stop();
    if (this.repeatEventId !== null) {
      transport.clear(this.repeatEventId);
      this.repeatEventId = null;
    }
    // Wipe any residual scheduled events before starting a fresh loop
    transport.cancel(0);

    transport.bpm.value = Math.max(60, Math.min(180, this.config.bpm));
    this.stepCounter = 0;
    this.isPlaying = true;

    this.repeatEventId = transport.scheduleRepeat((time) => {
      this.handleEighthNoteTick(time);
    }, '8n');

    transport.start('+0.06');
  }

  public stop(): void {
    const transport = Tone.getTransport();
    transport.stop();
    if (this.repeatEventId !== null) {
      transport.clear(this.repeatEventId);
      this.repeatEventId = null;
    }
    transport.cancel(0);

    this.isPlaying = false;
    this.stepCounter = 0;

    this.epiano?.releaseAll();
    this.pluck?.releaseAll();
    this.padSynth?.releaseAll();
    this.bassSynth?.releaseAll();
    this.auditionSynth?.releaseAll();

    this.activeChordListener?.(-1);
  }

  public getIsPlaying(): boolean {
    return this.isPlaying;
  }

  private handleEighthNoteTick(time: number): void {
    const { chords, transpose, pattern, drumMode, bpm } = this.config;
    if (chords.length === 0) return;

    const totalEighths = chords.reduce((acc, ch) => acc + Math.max(2, ch.beats * 2), 0);
    if (totalEighths <= 0) return;

    const loopPos = this.stepCounter % totalEighths;
    this.stepCounter += 1;

    // Locate active chord slot and offset within that chord
    let acc = 0;
    let slotIndex = 0;
    let localEighth = 0;
    let slotEighths = 8;

    for (let i = 0; i < chords.length; i++) {
      const len = Math.max(2, chords[i].beats * 2);
      if (loopPos < acc + len) {
        slotIndex = i;
        localEighth = loopPos - acc;
        slotEighths = len;
        break;
      }
      acc += len;
    }

    // Sync UI highlight accurately with Web Audio clock
    if (localEighth === 0) {
      const targetIndex = slotIndex;
      try {
        Tone.getDraw().schedule(() => {
          if (this.isPlaying) {
            this.activeChordListener?.(targetIndex);
          }
        }, time);
      } catch {
        // Ignore transient draw scheduling edge cases
      }
    }

    const slot = chords[slotIndex];
    const synth = this.getActiveSynth();
    if (synth && this.bassSynth) {
      try {
        const voicing = getChordVoicing(slot, transpose);
        const eighthSec = 60 / Math.max(60, bpm) / 2;
        const safeTime = Math.max(time, Tone.now() + 0.001);
        this.triggerPatternStep(
          synth,
          this.bassSynth,
          voicing,
          pattern,
          localEighth,
          slotEighths,
          eighthSec,
          safeTime,
        );
      } catch (err) {
        console.warn('[chordAudioEngine] pattern tick recovered:', err);
      }
    }

    try {
      this.triggerDrumStep(drumMode, loopPos % 8, time);
    } catch (err) {
      console.warn('[chordAudioEngine] drum tick recovered:', err);
    }
  }

  private triggerPatternStep(
    synth: Tone.PolySynth,
    bassSynth: Tone.PolySynth,
    voicing: { bass: string; upper: string[]; all: string[] },
    pattern: RhythmPattern,
    localEighth: number,
    slotEighths: number,
    eighthSec: number,
    time: number,
  ): void {
    const slotDuration = Math.max(0.2, slotEighths * eighthSec * 0.94);

    if (pattern === 'pad') {
      if (localEighth === 0) {
        bassSynth.triggerAttackRelease(voicing.bass, slotDuration, time, 0.62);
        synth.triggerAttackRelease(voicing.upper, slotDuration, time, 0.56);
      }
      return;
    }

    if (pattern === 'strum') {
      // 8-beat acoustic strum: D - D U - U D U (offsets 0, 2, 3, 5, 6, 7)
      if (localEighth === 0 || (slotEighths >= 8 && localEighth === 4)) {
        bassSynth.triggerAttackRelease(voicing.bass, eighthSec * 3.2, time, 0.65);
      }
      const strumMap: Record<number, { dir: 'down' | 'up'; vel: number; dur: number }> = {
        0: { dir: 'down', vel: 0.68, dur: eighthSec * 1.9 },
        2: { dir: 'down', vel: 0.54, dur: eighthSec * 1.1 },
        3: { dir: 'up', vel: 0.44, dur: eighthSec * 1.7 },
        5: { dir: 'up', vel: 0.46, dur: eighthSec * 1.0 },
        6: { dir: 'down', vel: 0.56, dur: eighthSec * 1.0 },
        7: { dir: 'up', vel: 0.36, dur: eighthSec * 0.85 },
      };
      const hit = strumMap[localEighth];
      if (hit) {
        const notes = hit.dir === 'down' ? voicing.upper : [...voicing.upper].reverse();
        notes.forEach((n, idx) => {
          synth.triggerAttackRelease(n, hit.dur, time + idx * 0.011, hit.vel);
        });
      }
      return;
    }

    if (pattern === 'arpeggio') {
      if (localEighth === 0 || (slotEighths >= 8 && localEighth === 4)) {
        bassSynth.triggerAttackRelease(voicing.bass, eighthSec * 3.6, time, 0.64);
      }
      const pool = voicing.upper;
      if (pool.length > 0) {
        const wave = pool.length >= 3
          ? [pool[0], pool[1], pool[2], pool[pool.length - 1], pool[1], pool[2], pool[pool.length - 1], pool[1]]
          : pool;
        const note = wave[localEighth % wave.length];
        const vel = localEighth % 2 === 0 ? 0.58 : 0.44;
        synth.triggerAttackRelease(note, eighthSec * 2.1, time, vel);
      }
      return;
    }

    // pattern === 'groove' (syncopated neo-soul / J-Pop comping)
    if (localEighth === 0) {
      bassSynth.triggerAttackRelease(voicing.bass, eighthSec * 2.6, time, 0.68);
      synth.triggerAttackRelease(voicing.upper, eighthSec * 2.5, time, 0.6);
    } else if (localEighth === 3) {
      bassSynth.triggerAttackRelease(voicing.bass, eighthSec * 1.8, time, 0.52);
      synth.triggerAttackRelease(voicing.upper, eighthSec * 2.2, time, 0.54);
    } else if (slotEighths >= 8 && localEighth === 6) {
      synth.triggerAttackRelease(voicing.upper, eighthSec * 1.5, time, 0.42);
    }
  }

  private triggerDrumStep(drumMode: DrumMode, barEighth: number, time: number): void {
    if (drumMode === 'off') return;

    if (drumMode === 'metronome') {
      if (barEighth % 2 === 0 && this.click) {
        const pitch = barEighth === 0 ? 'C6' : 'G5';
        const vel = barEighth === 0 ? 0.65 : 0.35;
        const t = this.nextSafeTime('click', time);
        this.click.triggerAttackRelease(pitch, '32n', t, vel);
      }
      return;
    }

    // Light lo-fi drum loop — each monophonic percussion synth uses its own monotonic time guard
    if ((barEighth === 0 || barEighth === 5) && this.kick) {
      const t = this.nextSafeTime('kick', time);
      this.kick.triggerAttackRelease('C1', '8n', t, barEighth === 0 ? 0.72 : 0.52);
    }
    if ((barEighth === 2 || barEighth === 6) && this.snare) {
      const t = this.nextSafeTime('snare', time);
      this.snare.triggerAttackRelease('16n', t, 0.48);
    }
    if (this.hat) {
      const vel = barEighth % 2 === 0 ? 0.32 : 0.18;
      const t = this.nextSafeTime('hat', time);
      this.hat.triggerAttackRelease('32n', t, vel);
    }
  }
}

export const chordAudioEngine = new ChordAudioEngine();
