import type { SpellType, VoiceChantEvent } from '../types';

/**
 * Minimal browser Web Speech API type declarations so strict TypeScript compiles
 * cleanly across DOM lib versions.
 */
interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
  readonly confidence: number;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string;
  readonly message?: string;
}

interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: ((this: SpeechRecognitionInstance, ev: Event) => void) | null;
  onend: ((this: SpeechRecognitionInstance, ev: Event) => void) | null;
  onerror:
    | ((this: SpeechRecognitionInstance, ev: SpeechRecognitionErrorEventLike) => void)
    | null;
  onresult:
    | ((this: SpeechRecognitionInstance, ev: SpeechRecognitionEventLike) => void)
    | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

interface WindowWithSpeech extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

interface ChantRule {
  canonicalKeyword: string;
  spellHint: SpellType | 'ANY';
  patterns: readonly string[];
}

/**
 * Chinese & Japanese Gojo spell keywords (plus common ASR homophones)
 * granting a 1.2x cursed technique chant buff.
 */
const CHANT_RULES: readonly ChantRule[] = [
  {
    canonicalKeyword: '无量空处',
    spellHint: 'UNLIMITED_VOID',
    patterns: [
      '无量空处',
      '无量空出',
      '無量空処',
      '领域展开',
      '領域展開',
      'りょういきてんかい',
      'むりょうくうしょ',
    ],
  },
  {
    canonicalKeyword: '虚式·茈',
    spellHint: 'PURPLE',
    patterns: ['虚式', '虛式', '茈', '紫', 'むらさき', 'きょしき'],
  },
  {
    canonicalKeyword: '术式顺转·苍',
    spellHint: 'BLUE',
    patterns: ['苍', '蒼', '顺转', '順転', 'あお'],
  },
  {
    canonicalKeyword: '术式反转·赫',
    spellHint: 'RED',
    patterns: ['赫', '反转', '反転', 'あか'],
  },
  {
    canonicalKeyword: '会赢的',
    spellHint: 'ANY',
    patterns: ['会赢的', '會贏的', '会赢', '勝つさ', 'かつさ'],
  },
];

export type VoiceChantListener = (event: VoiceChantEvent) => void;

export interface VoiceChantOptions {
  /** Recognition language (defaults to 'zh-CN', which also matches CJK kanji). */
  lang?: string;
  /** Chant power multiplier (defaults to 1.2 per design spec). */
  multiplier?: number;
  /** Minimum ms between duplicate emissions of the same keyword (default 900ms). */
  dedupeMs?: number;
  /** Duration in ms a matched chant stays active as a spell buff (default 2500ms). */
  buffWindowMs?: number;
}

/**
 * Optional Web Speech API voice chant recognizer.
 * Disabled by default; supports clean on/off toggle and graceful fallback on unsupported browsers.
 */
export class VoiceChantManager {
  private readonly lang: string;
  private readonly multiplier: number;
  private readonly dedupeMs: number;
  private readonly buffWindowMs: number;

  private recognition: SpeechRecognitionInstance | null = null;
  private enabled = false;
  private listening = false;
  private restartTimer: number | null = null;
  private lastChant: VoiceChantEvent | null = null;
  private lastKeywordTime = new Map<string, number>();
  private listeners = new Set<VoiceChantListener>();
  private lastError: string | null = null;

  constructor(options: VoiceChantOptions = {}) {
    this.lang = options.lang ?? 'zh-CN';
    this.multiplier = options.multiplier ?? 1.2;
    this.dedupeMs = options.dedupeMs ?? 900;
    this.buffWindowMs = options.buffWindowMs ?? 2500;
  }

  public isSupported(): boolean {
    return this.getSpeechCtor() !== null;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public isListening(): boolean {
    return this.listening;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public getLastChant(): VoiceChantEvent | null {
    return this.lastChant;
  }

  /**
   * Returns the active chant buff if a matching keyword was spoken within buffWindowMs
   * (default 2.5s, matching the +/-2s chant boost window in Section 7.2).
   */
  public getActiveChantBuff(
    nowMs: number = performance.now(),
    windowMs: number = this.buffWindowMs,
  ): VoiceChantEvent | null {
    if (!this.lastChant) return null;
    if (nowMs - this.lastChant.timestamp <= windowMs) {
      return this.lastChant;
    }
    return null;
  }

  public onChant(listener: VoiceChantListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Enables or disables microphone voice chant recognition.
   * Returns true if the requested state succeeded (false if unsupported or failed to start).
   */
  public setEnabled(enable: boolean): boolean {
    if (enable === this.enabled) {
      return this.enabled;
    }

    if (!enable) {
      this.enabled = false;
      this.clearRestartTimer();
      this.stopRecognition();
      return true;
    }

    const Ctor = this.getSpeechCtor();
    if (!Ctor) {
      this.enabled = false;
      this.lastError = '当前浏览器不支持 Web Speech API 语音咏唱。';
      return false;
    }

    this.enabled = true;
    this.lastError = null;
    this.startRecognition(Ctor);
    return true;
  }

  public toggle(): boolean {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  /**
   * Utility method to match an arbitrary transcript string (useful for testing or external ASR).
   */
  public processTranscript(
    transcript: string,
    timestampMs: number = performance.now(),
  ): VoiceChantEvent | null {
    const normalized = transcript.trim().toLowerCase();
    if (!normalized) return null;

    for (const rule of CHANT_RULES) {
      for (const pattern of rule.patterns) {
        if (normalized.includes(pattern.toLowerCase())) {
          const prevTime = this.lastKeywordTime.get(rule.canonicalKeyword) ?? -Infinity;
          if (timestampMs - prevTime < this.dedupeMs) {
            return null;
          }
          this.lastKeywordTime.set(rule.canonicalKeyword, timestampMs);

          const event: VoiceChantEvent = {
            keyword: rule.canonicalKeyword,
            spellHint: rule.spellHint,
            multiplier: this.multiplier,
            timestamp: timestampMs,
          };
          this.lastChant = event;
          for (const listener of this.listeners) {
            listener(event);
          }
          return event;
        }
      }
    }

    return null;
  }

  public dispose(): void {
    this.setEnabled(false);
    this.listeners.clear();
    this.lastKeywordTime.clear();
    this.lastChant = null;
  }

  private getSpeechCtor(): SpeechRecognitionCtor | null {
    if (typeof window === 'undefined') return null;
    const win = window as WindowWithSpeech;
    return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
  }

  private startRecognition(Ctor: SpeechRecognitionCtor): void {
    this.stopRecognition();

    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = this.lang;
      rec.maxAlternatives = 3;

      rec.onstart = () => {
        this.listening = true;
      };

      rec.onresult = (event: SpeechRecognitionEventLike) => {
        const now = performance.now();
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          for (let alt = 0; alt < res.length; alt++) {
            const text = res[alt]?.transcript;
            if (text) {
              const matched = this.processTranscript(text, now);
              if (matched) break;
            }
          }
        }
      };

      rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
        const errCode = event.error;
        if (
          errCode === 'not-allowed' ||
          errCode === 'service-not-allowed' ||
          errCode === 'audio-capture'
        ) {
          this.lastError = `麦克风不可用或权限被拒 (${errCode})，语音咏唱已关闭。`;
          this.enabled = false;
          this.listening = false;
          this.clearRestartTimer();
        } else if (errCode !== 'no-speech' && errCode !== 'aborted') {
          this.lastError = `语音识别异常 (${errCode})`;
        }
      };

      rec.onend = () => {
        this.listening = false;
        if (this.enabled) {
          this.clearRestartTimer();
          this.restartTimer = window.setTimeout(() => {
            if (!this.enabled) return;
            const NextCtor = this.getSpeechCtor();
            if (NextCtor) {
              this.startRecognition(NextCtor);
            }
          }, 450);
        }
      };

      this.recognition = rec;
      rec.start();
    } catch (err: unknown) {
      this.listening = false;
      this.enabled = false;
      this.lastError =
        err instanceof Error ? err.message : 'Failed to start SpeechRecognition';
    }
  }

  private stopRecognition(): void {
    if (this.recognition) {
      const rec = this.recognition;
      this.recognition = null;
      rec.onstart = null;
      rec.onend = null;
      rec.onerror = null;
      rec.onresult = null;
      try {
        rec.stop();
      } catch {
        try {
          rec.abort();
        } catch {
          // Ignore teardown errors when recognizer is already stopped.
        }
      }
    }
    this.listening = false;
  }

  private clearRestartTimer(): void {
    if (this.restartTimer !== null) {
      window.clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }
}
