import { BATTLE_BALANCE } from '../config/battleBalance';
import type { GameStage, GestureType, HudSnapshot, SpellCooldowns } from '../types';

export interface SixEyesHUDCallbacks {
  onStartPrologue?: () => void;
  onSkipPrologueStart?: () => void;
  onSkipActivePrologue?: () => void;
  onToggleCamera?: () => void;
  onToggleVoice?: () => void;
  onToggleMute?: () => void;
  onRetryPhase3?: () => void;
  onRestartFull?: () => void;
}

export interface BattleSummaryStats {
  elapsedSec: number;
  destroyedBlocks: number;
  gojoHpRemaining: number;
  controlMode: 'CAMERA' | 'KEYBOARD' | 'HYBRID';
}

interface SkillSlotDefinition {
  id: 'INFINITY' | 'BLUE' | 'RED' | 'PURPLE' | 'UNLIMITED_VOID' | 'DASH';
  name: string;
  keyHint: string;
  gestureHint: string;
  color: string;
  cooldownKey?: keyof SpellCooldowns;
}

const SKILL_SLOTS: readonly SkillSlotDefinition[] = [
  { id: 'INFINITY', name: '不可侵', keyHint: 'Space', gestureHint: '张掌', color: '#5ce6ff' },
  { id: 'BLUE', name: '苍', keyHint: 'Q', gestureHint: '抓握', color: '#1e90ff', cooldownKey: 'blue' },
  { id: 'RED', name: '赫', keyHint: 'E', gestureHint: '食指', color: '#ff2e55', cooldownKey: 'red' },
  { id: 'PURPLE', name: '虚式·茈', keyHint: 'R', gestureHint: '双手合拢', color: '#b84dff', cooldownKey: 'purple' },
  { id: 'UNLIMITED_VOID', name: '无量空处', keyHint: 'F', gestureHint: '中指搭食指', color: '#e0f2fe', cooldownKey: 'domain' },
  { id: 'DASH', name: '瞬移', keyHint: 'A/D/Shift', gestureHint: '横向挥手', color: '#7dd3fc', cooldownKey: 'dash' },
];

const GESTURE_LABELS: Record<GestureType, string> = {
  NONE: '待机',
  INFINITY: '无下限 · 不可侵',
  BLUE: '术式顺转 · 苍',
  RED: '术式反转 · 赫',
  PURPLE_CHARGE: '虚式 · 茈（蓄力合拢）',
  PURPLE_FIRE: '虚式 · 茈！',
  UNLIMITED_VOID: '领域展开 · 无量空处',
  DASH_LEFT: '左向瞬移',
  DASH_RIGHT: '右向瞬移',
};

const GESTURE_COLORS: Record<GestureType, string> = {
  NONE: '#5ce6ff',
  INFINITY: '#5ce6ff',
  BLUE: '#1e90ff',
  RED: '#ff2e55',
  PURPLE_CHARGE: '#c084fc',
  PURPLE_FIRE: '#b84dff',
  UNLIMITED_VOID: '#f4f9ff',
  DASH_LEFT: '#7dd3fc',
  DASH_RIGHT: '#7dd3fc',
};

const PHASE_LABELS: Record<1 | 2 | 3, string> = {
  1: 'P1 · 斩击交锋',
  2: 'P2 · 领域对拼 & 魔虚罗法轮',
  3: 'P3 · 绝命咏唱「世界斩」',
};

const RETICLE_CIRCUMFERENCE = 2 * Math.PI * 24;

interface SkillSlotRefs {
  def: SkillSlotDefinition;
  el: HTMLDivElement;
  chargeFill: HTMLDivElement;
  cdBadge: HTMLSpanElement;
}

/**
 * Renders and incrementally updates the entire Six Eyes HUD, Title Screen,
 * 223 Prologue guide, Domain Clash & World Slash QTE alerts, collapsible Webcam PIP,
 * Gesture Reference Sheet, Victory manga tribute, and 236 Airport Defeat screen.
 */
export class SixEyesHUD {
  private readonly hudRoot: HTMLElement;
  private readonly pipRoot: HTMLElement;
  private readonly callbacks: SixEyesHUDCallbacks;

  // Core layer containers
  private readonly vignetteEl: HTMLDivElement;
  private readonly reticleEl: HTMLDivElement;
  private readonly reticleRingEl: HTMLDivElement;
  private readonly reticleArcEl: SVGCircleElement;
  private readonly reticleDotEl: HTMLDivElement;
  private readonly reticleLabelEl: HTMLDivElement;

  // Top-left telemetry & top-right utility pills
  private readonly telemetryEl: HTMLDivElement;
  private readonly controlsEl: HTMLDivElement;
  private readonly cameraBtn: HTMLButtonElement;
  private readonly voiceBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly guideBtn: HTMLButtonElement;

  // Top Boss Bar (Sukuna + Mahoraga Wheel)
  private readonly bossBarEl: HTMLDivElement;
  private readonly bossNameEl: HTMLSpanElement;
  private readonly bossPhaseEl: HTMLSpanElement;
  private readonly bossHpTextEl: HTMLSpanElement;
  private readonly bossHpFillEl: HTMLDivElement;
  private readonly mahoragaBarEl: HTMLDivElement;
  private readonly wheelSvgEl: SVGSVGElement;
  private readonly bluePips: HTMLSpanElement[] = [];
  private readonly redPips: HTMLSpanElement[] = [];
  private readonly blueAdaptedBadge: HTMLSpanElement;
  private readonly redAdaptedBadge: HTMLSpanElement;

  // Center dynamic overlays (Prologue, Domain Clash, World Slash, Chant Toast, Generic Alert)
  private readonly prologuePanelEl: HTMLDivElement;
  private readonly prologueStepEl: HTMLSpanElement;
  private readonly prologuePromptEl: HTMLDivElement;
  private readonly prologueFillEl: HTMLDivElement;
  private readonly domainClashPanelEl: HTMLDivElement;
  private readonly domainClashVoidFill: HTMLDivElement;
  private readonly domainClashTimerEl: HTMLSpanElement;
  private readonly worldSlashPanelEl: HTMLDivElement;
  private readonly worldSlashChantEl: HTMLDivElement;
  private readonly worldSlashTimerFill: HTMLDivElement;
  private readonly genericAlertEl: HTMLDivElement;
  private readonly chantToastEl: HTMLDivElement;

  // Bottom Gojo Status & 6-Skill Dock
  private readonly bottomBarEl: HTMLDivElement;
  private readonly gojoHpTextEl: HTMLSpanElement;
  private readonly gojoHpFillEl: HTMLDivElement;
  private readonly gojoCeTextEl: HTMLSpanElement;
  private readonly gojoCeFillEl: HTMLDivElement;
  private readonly gojoCeRingArcEl: SVGCircleElement;
  private readonly gojoDomainTextEl: HTMLSpanElement;
  private readonly gojoDomainFillEl: HTMLDivElement;
  private readonly exhaustedTagEl: HTMLSpanElement;
  private readonly skillSlots: SkillSlotRefs[] = [];

  // Fullscreen overlays (Title, Victory, Defeat, Gesture Reference Sheet)
  private readonly titleScreenEl: HTMLDivElement;
  private readonly titleCamStatusEl: HTMLButtonElement;
  private readonly titleVoiceToggleEl: HTMLButtonElement;
  private readonly victoryScreenEl: HTMLDivElement;
  private readonly victoryStatsEl: HTMLDivElement;
  private readonly defeatScreenEl: HTMLDivElement;
  private readonly defeatStatsEl: HTMLDivElement;
  private readonly guideModalEl: HTMLDivElement;

  // Collapsible Webcam PIP
  private readonly pipWrapperEl: HTMLDivElement;
  private readonly pipToggleLabelEl: HTMLSpanElement;
  private readonly pipVideoEl: HTMLVideoElement;
  private readonly pipCanvasEl: HTMLCanvasElement;
  private readonly pipGestureTagEl: HTMLDivElement;
  private pipCollapsed = true;
  private pipManualToggle = false;
  private lastCameraAvailable: boolean | null = null;
  private readonly pipTitleLabelEl: HTMLSpanElement;

  // Tracking state
  private muted = false;
  private guideOpen = false;
  private battleStartMs: number | null = null;
  private finalElapsedSec = 0;
  private peakDestroyedBlocks = 0;
  private externalStats: BattleSummaryStats | null = null;
  private endStatsRenderedForStage: GameStage | null = null;
  private lastStage: GameStage | null = null;

  constructor(
    callbacks: SixEyesHUDCallbacks = {},
    hudRoot?: HTMLElement | null,
    pipRoot?: HTMLElement | null,
  ) {
    const resolvedHud = hudRoot ?? document.getElementById('hud-root');
    const resolvedPip = pipRoot ?? document.getElementById('pip-root');
    if (!resolvedHud || !resolvedPip) {
      throw new Error('SixEyesHUD requires #hud-root and #pip-root elements in index.html.');
    }
    this.hudRoot = resolvedHud;
    this.pipRoot = resolvedPip;
    this.callbacks = callbacks;

    this.injectScopedStyles();
    this.hudRoot.innerHTML = '';
    this.pipRoot.innerHTML = '';

    // 1. Six Eyes Vignette
    this.vignetteEl = document.createElement('div');
    this.vignetteEl.className = 'six-eyes-vignette';
    this.hudRoot.appendChild(this.vignetteEl);

    // 2. Dynamic Crosshair / Reticle with SVG Charge Ring
    this.reticleEl = document.createElement('div');
    this.reticleEl.className = 'six-eyes-reticle hidden';
    this.reticleEl.innerHTML = `
      <div class="six-eyes-reticle-ring"></div>
      <svg class="reticle-charge-svg" viewBox="0 0 58 58" aria-hidden="true">
        <circle class="reticle-charge-arc" cx="29" cy="29" r="24"
          stroke-dasharray="${RETICLE_CIRCUMFERENCE.toFixed(1)}"
          stroke-dashoffset="${RETICLE_CIRCUMFERENCE.toFixed(1)}"></circle>
      </svg>
      <div class="reticle-center-dot"></div>
      <div class="reticle-gesture-label"></div>
    `;
    this.reticleRingEl = this.reticleEl.querySelector('.six-eyes-reticle-ring') as HTMLDivElement;
    this.reticleArcEl = this.reticleEl.querySelector('.reticle-charge-arc') as SVGCircleElement;
    this.reticleDotEl = this.reticleEl.querySelector('.reticle-center-dot') as HTMLDivElement;
    this.reticleLabelEl = this.reticleEl.querySelector('.reticle-gesture-label') as HTMLDivElement;
    this.hudRoot.appendChild(this.reticleEl);

    // 3. Top-Left subtle telemetry (FPS / Destroyed Blocks / Mode)
    this.telemetryEl = document.createElement('div');
    this.telemetryEl.className = 'six-eyes-telemetry hidden';
    this.hudRoot.appendChild(this.telemetryEl);

    // 4. Top-Right Utility Controls
    this.controlsEl = document.createElement('div');
    this.controlsEl.className = 'hud-controls';
    this.cameraBtn = this.makePillButton('📷 摄像头: 检测中', () => this.callbacks.onToggleCamera?.());
    this.voiceBtn = this.makePillButton('🎙️ 语音咏唱: 关', () => this.callbacks.onToggleVoice?.());
    this.muteBtn = this.makePillButton('🔊 音效', () => this.callbacks.onToggleMute?.());
    this.guideBtn = this.makePillButton('📖 手势图鉴', () => this.toggleGuide());
    this.controlsEl.append(this.cameraBtn, this.voiceBtn, this.muteBtn, this.guideBtn);
    this.hudRoot.appendChild(this.controlsEl);

    // 5. Top Boss HUD (Sukuna HP + 70% / 25% markers + Mahoraga Wheel)
    this.bossBarEl = document.createElement('div');
    this.bossBarEl.className = 'hud-top-bar hidden';
    this.bossBarEl.innerHTML = `
      <div class="boss-header">
        <span class="boss-name">两面宿傩（伏黑惠）</span>
        <div class="boss-header-right">
          <span class="boss-hp-text">1000 / 1000</span>
          <span class="boss-phase-tag">P1 · 斩击交锋</span>
        </div>
      </div>
      <div class="boss-hp-track">
        <div class="boss-hp-fill" style="width: 100%"></div>
        <div class="boss-hp-marker" style="left: ${BATTLE_BALANCE.sukuna.phase3ThresholdRatio * 100}%" title="P3 世界斩临界 (25%)"></div>
        <div class="boss-hp-marker" style="left: ${BATTLE_BALANCE.sukuna.phase2ThresholdRatio * 100}%" title="P2 领域与法轮临界 (70%)"></div>
      </div>
      <div class="mahoraga-bar hidden">
        <svg class="mahoraga-wheel-svg" viewBox="0 0 36 36" width="26" height="26" aria-hidden="true">
          <circle cx="18" cy="18" r="12" fill="none" stroke="#f5c84c" stroke-width="2.2" />
          <circle cx="18" cy="18" r="3.2" fill="#f5c84c" />
          <g stroke="#f5c84c" stroke-width="2" stroke-linecap="round">
            <line x1="18" y1="2" x2="18" y2="34" />
            <line x1="2" y1="18" x2="34" y2="18" />
            <line x1="6.7" y1="6.7" x2="29.3" y2="29.3" />
            <line x1="29.3" y1="6.7" x2="6.7" y2="29.3" />
          </g>
        </svg>
        <div class="adapt-group">
          <span class="adapt-label blue">苍</span>
          <span class="wheel-segments" data-adapt="blue"></span>
          <span class="adapt-badge blue hidden">已适应 -75%</span>
        </div>
        <div class="adapt-group">
          <span class="adapt-label red">赫</span>
          <span class="wheel-segments" data-adapt="red"></span>
          <span class="adapt-badge red hidden">已适应 -75%</span>
        </div>
      </div>
    `;
    this.bossNameEl = this.bossBarEl.querySelector('.boss-name') as HTMLSpanElement;
    this.bossPhaseEl = this.bossBarEl.querySelector('.boss-phase-tag') as HTMLSpanElement;
    this.bossHpTextEl = this.bossBarEl.querySelector('.boss-hp-text') as HTMLSpanElement;
    this.bossHpFillEl = this.bossBarEl.querySelector('.boss-hp-fill') as HTMLDivElement;
    this.mahoragaBarEl = this.bossBarEl.querySelector('.mahoraga-bar') as HTMLDivElement;
    this.wheelSvgEl = this.bossBarEl.querySelector('.mahoraga-wheel-svg') as SVGSVGElement;
    this.blueAdaptedBadge = this.bossBarEl.querySelector('.adapt-badge.blue') as HTMLSpanElement;
    this.redAdaptedBadge = this.bossBarEl.querySelector('.adapt-badge.red') as HTMLSpanElement;

    const blueSegHost = this.bossBarEl.querySelector('[data-adapt="blue"]') as HTMLSpanElement;
    const redSegHost = this.bossBarEl.querySelector('[data-adapt="red"]') as HTMLSpanElement;
    for (let i = 0; i < BATTLE_BALANCE.sukuna.adaptation.maxStacks; i++) {
      const bp = document.createElement('span');
      bp.className = 'wheel-pip';
      blueSegHost.appendChild(bp);
      this.bluePips.push(bp);

      const rp = document.createElement('span');
      rp.className = 'wheel-pip';
      redSegHost.appendChild(rp);
      this.redPips.push(rp);
    }
    this.hudRoot.appendChild(this.bossBarEl);

    // 6. Center Alerts & Event Panels
    this.prologuePanelEl = document.createElement('div');
    this.prologuePanelEl.className = 'hud-alert-banner prologue-panel hidden';
    this.prologuePanelEl.innerHTML = `
      <div class="prologue-header">
        <span class="prologue-step-tag">第 223 话 · 手势校准 1 / 3</span>
        <button type="button" class="prologue-skip-btn">跳过序幕 →</button>
      </div>
      <div class="prologue-prompt-text">比出抓握爪形手势（或按 Q）凝聚「苍」</div>
      <div class="prologue-progress-track">
        <div class="prologue-progress-fill" style="width: 0%"></div>
      </div>
    `;
    this.prologueStepEl = this.prologuePanelEl.querySelector('.prologue-step-tag') as HTMLSpanElement;
    this.prologuePromptEl = this.prologuePanelEl.querySelector('.prologue-prompt-text') as HTMLDivElement;
    this.prologueFillEl = this.prologuePanelEl.querySelector('.prologue-progress-fill') as HTMLDivElement;
    const skipActiveBtn = this.prologuePanelEl.querySelector('.prologue-skip-btn') as HTMLButtonElement;
    skipActiveBtn.addEventListener('click', () => this.callbacks.onSkipActivePrologue?.());
    this.hudRoot.appendChild(this.prologuePanelEl);

    this.domainClashPanelEl = document.createElement('div');
    this.domainClashPanelEl.className = 'hud-alert-banner domain-clash-panel hidden';
    this.domainClashPanelEl.innerHTML = `
      <div class="clash-title-row">
        <span class="clash-side-void">無量空処</span>
        <span class="clash-timer">2.8s</span>
        <span class="clash-side-shrine">伏魔御廚子</span>
      </div>
      <div class="clash-bar-track">
        <div class="clash-bar-void" style="width: 50%"></div>
      </div>
      <div class="clash-hint">中指搭食指交叉结印（或按 F）压制宿傩领域！</div>
    `;
    this.domainClashVoidFill = this.domainClashPanelEl.querySelector('.clash-bar-void') as HTMLDivElement;
    this.domainClashTimerEl = this.domainClashPanelEl.querySelector('.clash-timer') as HTMLSpanElement;
    this.hudRoot.appendChild(this.domainClashPanelEl);

    this.worldSlashPanelEl = document.createElement('div');
    this.worldSlashPanelEl.className = 'hud-alert-banner danger world-slash-panel hidden';
    this.worldSlashPanelEl.innerHTML = `
      <div class="world-slash-chant">龙鳞 · 反发 · 成双之流星</div>
      <div class="world-slash-alert">空间切断 — 不可侵无效！快瞬移！</div>
      <div class="world-slash-sub">快速横向挥手 或 按 A / D / Shift 瞬移闪避</div>
      <div class="world-slash-timer-track">
        <div class="world-slash-timer-fill" style="width: 100%"></div>
      </div>
    `;
    this.worldSlashChantEl = this.worldSlashPanelEl.querySelector('.world-slash-chant') as HTMLDivElement;
    this.worldSlashTimerFill = this.worldSlashPanelEl.querySelector('.world-slash-timer-fill') as HTMLDivElement;
    this.hudRoot.appendChild(this.worldSlashPanelEl);

    this.genericAlertEl = document.createElement('div');
    this.genericAlertEl.className = 'hud-alert-banner generic-alert hidden';
    this.hudRoot.appendChild(this.genericAlertEl);

    this.chantToastEl = document.createElement('div');
    this.chantToastEl.className = 'chant-buff-toast hidden';
    this.hudRoot.appendChild(this.chantToastEl);

    // 7. Bottom Gojo Status & 6-Skill Dock
    this.bottomBarEl = document.createElement('div');
    this.bottomBarEl.className = 'hud-bottom-bar hidden';
    const ceRingCirc = (2 * Math.PI * 16).toFixed(1);
    this.bottomBarEl.innerHTML = `
      <div class="gojo-bars-row">
        <div class="stat-meter">
          <div class="stat-meter-label">
            <span>五条悟 · 生命</span>
            <span class="gojo-hp-text">100 / 100</span>
          </div>
          <div class="stat-track"><div class="stat-fill-hp" style="width: 100%"></div></div>
        </div>
        <div class="stat-meter ce-meter-wrap">
          <div class="stat-meter-label">
            <span class="ce-label-wrap">
              <svg class="ce-mini-ring" viewBox="0 0 38 38" width="18" height="18" aria-hidden="true">
                <circle cx="19" cy="19" r="16" fill="none" stroke="rgba(92,230,255,0.2)" stroke-width="4" />
                <circle class="ce-mini-ring-arc" cx="19" cy="19" r="16" fill="none" stroke="#5ce6ff" stroke-width="4"
                  stroke-dasharray="${ceRingCirc}" stroke-dashoffset="0" transform="rotate(-90 19 19)" />
              </svg>
              <span>咒力（无下限）</span>
              <span class="ce-exhausted-tag hidden">咒力枯竭！</span>
            </span>
            <span class="gojo-ce-text">100 / 100</span>
          </div>
          <div class="stat-track"><div class="stat-fill-ce" style="width: 100%"></div></div>
        </div>
        <div class="stat-meter">
          <div class="stat-meter-label">
            <span>领域槽</span>
            <span class="gojo-domain-text">0%</span>
          </div>
          <div class="stat-track"><div class="stat-fill-domain" style="width: 0%"></div></div>
        </div>
      </div>
      <div class="skill-dock"></div>
    `;
    this.gojoHpTextEl = this.bottomBarEl.querySelector('.gojo-hp-text') as HTMLSpanElement;
    this.gojoHpFillEl = this.bottomBarEl.querySelector('.stat-fill-hp') as HTMLDivElement;
    this.gojoCeTextEl = this.bottomBarEl.querySelector('.gojo-ce-text') as HTMLSpanElement;
    this.gojoCeFillEl = this.bottomBarEl.querySelector('.stat-fill-ce') as HTMLDivElement;
    this.gojoCeRingArcEl = this.bottomBarEl.querySelector('.ce-mini-ring-arc') as SVGCircleElement;
    this.gojoDomainTextEl = this.bottomBarEl.querySelector('.gojo-domain-text') as HTMLSpanElement;
    this.gojoDomainFillEl = this.bottomBarEl.querySelector('.stat-fill-domain') as HTMLDivElement;
    this.exhaustedTagEl = this.bottomBarEl.querySelector('.ce-exhausted-tag') as HTMLSpanElement;

    const dock = this.bottomBarEl.querySelector('.skill-dock') as HTMLDivElement;
    for (const def of SKILL_SLOTS) {
      const slot = document.createElement('div');
      slot.className = 'skill-slot';
      slot.style.setProperty('--slot-color', def.color);
      slot.innerHTML = `
        <span class="skill-slot-name">${def.name}</span>
        <span class="skill-slot-key">${def.gestureHint} · [${def.keyHint}]</span>
        <span class="skill-cd-badge hidden"></span>
        <div class="skill-charge-track"><div class="skill-charge-fill"></div></div>
      `;
      dock.appendChild(slot);
      this.skillSlots.push({
        def,
        el: slot,
        chargeFill: slot.querySelector('.skill-charge-fill') as HTMLDivElement,
        cdBadge: slot.querySelector('.skill-cd-badge') as HTMLSpanElement,
      });
    }
    this.hudRoot.appendChild(this.bottomBarEl);

    // 8. Title Screen Overlay
    this.titleScreenEl = document.createElement('div');
    this.titleScreenEl.className = 'screen-overlay title-screen';
    this.titleScreenEl.innerHTML = `
      <div class="title-date-tag">2018.12.24 // SHINJUKU DECISIVE BATTLE</div>
      <h1 class="title-main">会赢的：新宿决战</h1>
      <p class="title-sub">五条悟第一人称手势体感 3D · 改写 236 话结局</p>
      <div class="title-status-pills">
        <button type="button" class="hud-pill-btn title-cam-btn">📷 摄像头：检测中（支持键盘回退）</button>
        <button type="button" class="hud-pill-btn title-voice-btn">🎙️ 语音咏唱（120% 增幅）：关</button>
      </div>
      <div class="gesture-legend-grid">
        <div class="gesture-legend-card"><strong style="color:#5ce6ff">无下限 · 不可侵</strong><span>五指张掌朝前 / [Space] 拦截「解」</span></div>
        <div class="gesture-legend-card"><strong style="color:#1e90ff">术式顺转 · 苍</strong><span>单手爪形抓握 / [Q] 引力塌缩吸楼</span></div>
        <div class="gesture-legend-card"><strong style="color:#ff2e55">术式反转 · 赫</strong><span>单食指直指镜头 / [E] 高能爆破击退</span></div>
        <div class="gesture-legend-card"><strong style="color:#b84dff">虚式 · 茈</strong><span>双手蓝红合拢前推 / [R] 贯穿破防</span></div>
        <div class="gesture-legend-card"><strong style="color:#f4f9ff">领域展开 · 无量空处</strong><span>中指搭食指交叉 / [F] 领域对拼定身</span></div>
        <div class="gesture-legend-card"><strong style="color:#7dd3fc">瞬移闪避</strong><span>单手快速左右挥扫 / [A/D/Shift] 躲世界斩</span></div>
      </div>
      <div class="primary-cta-row">
        <button type="button" class="cta-btn btn-start-prologue">开始新宿决战（含223话校准序幕）</button>
        <button type="button" class="cta-btn secondary btn-skip-prologue">跳过序幕直接开战</button>
      </div>
    `;
    this.titleCamStatusEl = this.titleScreenEl.querySelector('.title-cam-btn') as HTMLButtonElement;
    this.titleVoiceToggleEl = this.titleScreenEl.querySelector('.title-voice-btn') as HTMLButtonElement;
    this.titleCamStatusEl.addEventListener('click', () => this.callbacks.onToggleCamera?.());
    this.titleVoiceToggleEl.addEventListener('click', () => this.callbacks.onToggleVoice?.());
    (this.titleScreenEl.querySelector('.btn-start-prologue') as HTMLButtonElement).addEventListener(
      'click',
      () => this.callbacks.onStartPrologue?.(),
    );
    (this.titleScreenEl.querySelector('.btn-skip-prologue') as HTMLButtonElement).addEventListener(
      'click',
      () => this.callbacks.onSkipPrologueStart?.(),
    );
    this.hudRoot.appendChild(this.titleScreenEl);

    // 9. Victory Screen (B&W Manga Panel Tribute)
    this.victoryScreenEl = document.createElement('div');
    this.victoryScreenEl.className = 'screen-overlay victory-screen hidden';
    this.victoryScreenEl.innerHTML = `
      <div class="manga-panel-card">
        <div class="manga-chapter-stamp">SHINJUKU SHOWDOWN // CH.236 REWRITTEN</div>
        <div class="victory-quote">「会赢的。」</div>
        <div class="victory-quote-jp">勝 つ さ 。</div>
        <p class="victory-sub">现代最强 · 五条悟 击败了两面宿傩</p>
        <div class="battle-stats-strip victory-stats"></div>
        <div class="primary-cta-row">
          <button type="button" class="cta-btn btn-victory-replay">再战新宿</button>
          <button type="button" class="cta-btn secondary victory-secondary btn-victory-prologue">重温 223 话序幕</button>
        </div>
      </div>
    `;
    this.victoryStatsEl = this.victoryScreenEl.querySelector('.victory-stats') as HTMLDivElement;
    (this.victoryScreenEl.querySelector('.btn-victory-replay') as HTMLButtonElement).addEventListener(
      'click',
      () => this.callbacks.onRestartFull?.(),
    );
    (this.victoryScreenEl.querySelector('.btn-victory-prologue') as HTMLButtonElement).addEventListener(
      'click',
      () => this.callbacks.onStartPrologue?.(),
    );
    this.hudRoot.appendChild(this.victoryScreenEl);

    // 10. Defeat Screen (236 Airport Easter Egg)
    this.defeatScreenEl = document.createElement('div');
    this.defeatScreenEl.className = 'screen-overlay defeat-screen hidden';
    this.defeatScreenEl.innerHTML = `
      <div class="airport-boarding-card">
        <div class="airport-tag">✈ HANEDA TERMINAL // FLIGHT 236 · NORTH OR SOUTH</div>
        <h2 class="defeat-title">机场候机室</h2>
        <p class="defeat-quote">「宿傩强得离谱，甚至连『世界斩』都用出来了……<br />不过这一次，换个身位瞬移就能反杀！」</p>
        <div class="airport-tip">提示：世界斩会直接穿透「不可侵」，看到红紫预警线必须立刻挥手瞬移（或按 A / D / Shift）！</div>
        <div class="battle-stats-strip defeat-stats"></div>
        <div class="primary-cta-row">
          <button type="button" class="cta-btn btn-retry-p3">重战 P3（反杀世界斩）</button>
          <button type="button" class="cta-btn secondary btn-restart-full">从头再战</button>
        </div>
      </div>
    `;
    this.defeatStatsEl = this.defeatScreenEl.querySelector('.defeat-stats') as HTMLDivElement;
    (this.defeatScreenEl.querySelector('.btn-retry-p3') as HTMLButtonElement).addEventListener(
      'click',
      () => this.callbacks.onRetryPhase3?.(),
    );
    (this.defeatScreenEl.querySelector('.btn-restart-full') as HTMLButtonElement).addEventListener(
      'click',
      () => this.callbacks.onRestartFull?.(),
    );
    this.hudRoot.appendChild(this.defeatScreenEl);

    // 11. Gesture Reference Cheat-Sheet Modal
    this.guideModalEl = document.createElement('div');
    this.guideModalEl.className = 'gesture-guide-drawer hidden';
    this.guideModalEl.innerHTML = `
      <div class="guide-header">
        <span>六眼术式手势 & 键盘速查</span>
        <button type="button" class="guide-close-btn" aria-label="关闭">✕</button>
      </div>
      <div class="guide-list">
        <div><strong style="color:#5ce6ff">不可侵 [Space]</strong>：五指张掌朝前，拦截普通「解」斩击，持续耗咒力。</div>
        <div><strong style="color:#1e90ff">苍 [Q]</strong>：五指半曲爪形保持 0.25s，释放引力奇点卷碎建筑。</div>
        <div><strong style="color:#ff2e55">赫 [E]</strong>：仅食指直指镜头保持 0.25s，发射高能斥力爆破。</div>
        <div><strong style="color:#b84dff">虚式·茈 [R]</strong>：双手分呈蓝/红后快速合拢前推，贯穿大楼并击穿法轮适应！</div>
        <div><strong style="color:#f4f9ff">无量空处 [F]</strong>：中指搭食指交叉（或紧并）保持 0.45s，领域对拼压制定身 4 秒。</div>
        <div><strong style="color:#7dd3fc">瞬移 [A/D/Shift]</strong>：单手快速左右挥扫，含无敌帧，P3 躲避「世界斩」必备！</div>
      </div>
    `;
    (this.guideModalEl.querySelector('.guide-close-btn') as HTMLButtonElement).addEventListener(
      'click',
      () => this.toggleGuide(false),
    );
    this.hudRoot.appendChild(this.guideModalEl);

    // 12. Collapsible Bottom-Right Webcam Skeleton PIP (#pip-root)
    this.pipWrapperEl = document.createElement('div');
    this.pipWrapperEl.className = 'webcam-pip collapsed hidden';
    this.pipWrapperEl.innerHTML = `
      <div class="webcam-pip-header">
        <span class="pip-title-label">手部骨架监测</span>
        <span class="pip-toggle-label">展开 ▴</span>
      </div>
      <div class="webcam-pip-stage">
        <video class="webcam-pip-video" autoplay playsinline muted></video>
        <canvas class="webcam-pip-overlay" width="224" height="150"></canvas>
        <div class="pip-gesture-tag">待机</div>
      </div>
    `;
    this.pipTitleLabelEl = this.pipWrapperEl.querySelector('.pip-title-label') as HTMLSpanElement;
    this.pipToggleLabelEl = this.pipWrapperEl.querySelector('.pip-toggle-label') as HTMLSpanElement;
    this.pipVideoEl = this.pipWrapperEl.querySelector('.webcam-pip-video') as HTMLVideoElement;
    this.pipCanvasEl = this.pipWrapperEl.querySelector('.webcam-pip-overlay') as HTMLCanvasElement;
    this.pipGestureTagEl = this.pipWrapperEl.querySelector('.pip-gesture-tag') as HTMLDivElement;

    (this.pipWrapperEl.querySelector('.webcam-pip-header') as HTMLDivElement).addEventListener(
      'click',
      () => {
        this.pipManualToggle = true;
        this.setPipCollapsed(!this.pipCollapsed);
      },
    );
    this.pipRoot.appendChild(this.pipWrapperEl);
  }

  /** Returns the PIP skeleton overlay canvas for WebcamManager landmark drawing. */
  public getPipCanvas(): HTMLCanvasElement {
    return this.pipCanvasEl;
  }

  /** Returns the PIP video element so WebcamManager can bind the live MediaStream. */
  public getPipVideo(): HTMLVideoElement {
    return this.pipVideoEl;
  }

  /** Convenience helper to bind or clear a MediaStream on the PIP video preview. */
  public setCameraStream(stream: MediaStream | null): void {
    this.pipVideoEl.srcObject = stream;
    if (stream) {
      void this.pipVideoEl.play().catch(() => undefined);
    }
  }

  /** Updates the mute button label to mirror CursedAudioEngine state. */
  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.muteBtn.textContent = this.muted ? '🔇 已静音' : '🔊 音效';
    this.muteBtn.classList.toggle('active', !this.muted);
  }

  /** Optional explicit battle summary stats override for Victory/Defeat screens. */
  public setBattleStats(stats: BattleSummaryStats | null): void {
    this.externalStats = stats;
    this.endStatsRenderedForStage = null;
  }

  /** Toggles the floating Gesture Reference Cheat-Sheet. */
  public toggleGuide(forceState?: boolean): void {
    this.guideOpen = forceState ?? !this.guideOpen;
    this.guideModalEl.classList.toggle('hidden', !this.guideOpen);
    this.guideBtn.classList.toggle('active', this.guideOpen);
  }

  /**
   * Main per-frame HUD render pass driven by `HudSnapshot`.
   */
  public update(snapshot: HudSnapshot): void {
    const stage = snapshot.stage;
    const isTitle = stage === 'TITLE';
    const isVictory = stage === 'VICTORY';
    const isDefeat = stage === 'DEFEAT';
    const isEndScreen = isVictory || isDefeat;
    const inActivePlay = !isTitle && !isEndScreen;
    const isPrologue = stage === 'PROLOGUE';

    // Track session timer & destruction peak automatically
    if (stage !== this.lastStage) {
      if (stage === 'PROLOGUE' || (stage === 'PHASE_1' && this.battleStartMs === null)) {
        this.battleStartMs = performance.now();
        this.peakDestroyedBlocks = 0;
        this.externalStats = null;
      } else if (stage === 'TITLE') {
        this.battleStartMs = null;
      } else if (isEndScreen && this.battleStartMs !== null) {
        this.finalElapsedSec = Math.max(1, (performance.now() - this.battleStartMs) / 1000);
      }
      this.lastStage = stage;
    }

    if (typeof snapshot.destroyedBlocks === 'number') {
      this.peakDestroyedBlocks = Math.max(this.peakDestroyedBlocks, snapshot.destroyedBlocks);
    }

    // Screen overlays visibility
    this.titleScreenEl.classList.toggle('hidden', !isTitle);
    this.victoryScreenEl.classList.toggle('hidden', !isVictory);
    this.defeatScreenEl.classList.toggle('hidden', !isDefeat);

    // Combat HUD visibility
    this.reticleEl.classList.toggle('hidden', !inActivePlay);
    this.bottomBarEl.classList.toggle('hidden', !inActivePlay);
    this.bossBarEl.classList.toggle('hidden', !inActivePlay || isPrologue);
    this.telemetryEl.classList.toggle('hidden', !inActivePlay);
    // Hide PIP on TITLE and end screens so Title cityscape stays unobstructed
    this.pipWrapperEl.classList.toggle('hidden', !inActivePlay);

    // Auto-collapse PIP when no camera is active unless user explicitly expanded it;
    // auto-expand when camera transitions from unavailable -> available.
    if (this.lastCameraAvailable !== snapshot.cameraAvailable) {
      this.lastCameraAvailable = snapshot.cameraAvailable;
      this.pipManualToggle = false;
      this.setPipCollapsed(!snapshot.cameraAvailable);
    } else if (!snapshot.cameraAvailable && !this.pipManualToggle && !this.pipCollapsed) {
      this.setPipCollapsed(true);
    }
    this.pipTitleLabelEl.textContent = snapshot.cameraAvailable ? '📷 手部骨架' : '⌨️ 手势窗';

    // Sync utility pills & title toggles
    this.syncControls(snapshot);

    // Six Eyes Vignette mood
    this.vignetteEl.classList.toggle('infinity-active', snapshot.infinityActive && inActivePlay);
    this.vignetteEl.classList.toggle(
      'shrine-danger',
      stage === 'SHRINE_STORM' || stage === 'WORLD_SLASH_QTE',
    );
    this.vignetteEl.classList.toggle('void-active', stage === 'VOID_STUN');

    if (inActivePlay) {
      this.updateReticle(snapshot);
      this.updatePlayerBars(snapshot);
      this.updateSkillDock(snapshot);
      if (!isPrologue) {
        this.updateBossHud(snapshot);
      }
      this.updateAlerts(snapshot);
      this.updateTelemetry(snapshot);
    } else {
      this.prologuePanelEl.classList.add('hidden');
      this.domainClashPanelEl.classList.add('hidden');
      this.worldSlashPanelEl.classList.add('hidden');
      this.genericAlertEl.classList.add('hidden');
      this.chantToastEl.classList.add('hidden');
    }

    // PIP live gesture indicator
    const gestureColor = GESTURE_COLORS[snapshot.activeGesture];
    this.pipGestureTagEl.textContent = snapshot.cameraAvailable
      ? GESTURE_LABELS[snapshot.activeGesture]
      : `键盘模式 · ${GESTURE_LABELS[snapshot.activeGesture]}`;
    this.pipGestureTagEl.style.color = gestureColor;

    // End screen stats (rendered once per stage entry or when externalStats updates)
    if (isVictory && this.endStatsRenderedForStage !== 'VICTORY') {
      this.renderEndStats(this.victoryStatsEl, snapshot);
      this.endStatsRenderedForStage = 'VICTORY';
    } else if (isDefeat && this.endStatsRenderedForStage !== 'DEFEAT') {
      this.renderEndStats(this.defeatStatsEl, snapshot);
      this.endStatsRenderedForStage = 'DEFEAT';
    } else if (!isEndScreen) {
      this.endStatsRenderedForStage = null;
    }
  }

  public dispose(): void {
    this.hudRoot.innerHTML = '';
    this.pipRoot.innerHTML = '';
  }

  // ---------------------------------------------------------------------------
  // Incremental DOM Update Helpers
  // ---------------------------------------------------------------------------

  private syncControls(s: HudSnapshot): void {
    const camLabel = s.cameraAvailable
      ? s.controlMode === 'KEYBOARD'
        ? '⌨️ 键盘模式'
        : '📷 摄像头已连接'
      : '⌨️ 键盘保底模式';
    this.cameraBtn.textContent = camLabel;
    this.cameraBtn.classList.toggle('active', s.cameraAvailable && s.controlMode !== 'KEYBOARD');

    const voiceLabel = s.voiceEnabled
      ? s.voiceListening
        ? '🎙️ 语音咏唱: 监听中'
        : '🎙️ 语音咏唱: 开'
      : '🎙️ 语音咏唱: 关';
    this.voiceBtn.textContent = voiceLabel;
    this.voiceBtn.classList.toggle('active', s.voiceEnabled);

    this.titleCamStatusEl.textContent = s.cameraAvailable
      ? '📷 摄像头已就绪（点此切换模式）'
      : '⌨️ 未检测到摄像头（自动启用键盘模式 · 点此重试）';
    this.titleCamStatusEl.classList.toggle('active', s.cameraAvailable);

    this.titleVoiceToggleEl.textContent = s.voiceEnabled
      ? '🎙️ 语音咏唱（120% 增幅）：已开启'
      : '🎙️ 语音咏唱（120% 增幅）：关（可选）';
    this.titleVoiceToggleEl.classList.toggle('active', s.voiceEnabled);
  }

  private updateReticle(s: HudSnapshot): void {
    const offsetX = Math.max(-1, Math.min(1, s.aimOffset.x)) * 24;
    const offsetY = Math.max(-1, Math.min(1, s.aimOffset.y)) * 20;
    this.reticleEl.style.left = `calc(50% + ${offsetX.toFixed(2)}vw)`;
    this.reticleEl.style.top = `calc(50% + ${offsetY.toFixed(2)}vh)`;

    const color = GESTURE_COLORS[s.activeGesture];
    this.reticleRingEl.style.borderColor = color;
    this.reticleRingEl.style.boxShadow = `0 0 18px ${color}88, inset 0 0 12px ${color}44`;
    this.reticleDotEl.style.backgroundColor = color;
    this.reticleArcEl.style.stroke = color;

    const progress = Math.max(0, Math.min(1, s.chargeProgress));
    const dashOffset = RETICLE_CIRCUMFERENCE * (1 - progress);
    this.reticleArcEl.style.strokeDashoffset = dashOffset.toFixed(1);

    this.reticleLabelEl.textContent = s.activeGesture === 'NONE' ? '' : GESTURE_LABELS[s.activeGesture];
    this.reticleLabelEl.style.color = color;
  }

  private updatePlayerBars(s: HudSnapshot): void {
    const hpRatio = s.gojoMaxHp > 0 ? Math.max(0, Math.min(1, s.gojoHp / s.gojoMaxHp)) : 0;
    this.gojoHpFillEl.style.width = `${(hpRatio * 100).toFixed(1)}%`;
    this.gojoHpTextEl.textContent = `${Math.ceil(s.gojoHp)} / ${s.gojoMaxHp}`;

    const ceRatio =
      s.maxCursedEnergy > 0 ? Math.max(0, Math.min(1, s.cursedEnergy / s.maxCursedEnergy)) : 0;
    this.gojoCeFillEl.style.width = `${(ceRatio * 100).toFixed(1)}%`;
    this.gojoCeFillEl.classList.toggle('exhausted', s.energyExhausted);
    this.gojoCeTextEl.textContent = `${Math.round(s.cursedEnergy)} / ${s.maxCursedEnergy}`;
    this.exhaustedTagEl.classList.toggle('hidden', !s.energyExhausted);

    const ringCirc = 2 * Math.PI * 16;
    this.gojoCeRingArcEl.style.strokeDashoffset = (ringCirc * (1 - ceRatio)).toFixed(1);
    this.gojoCeRingArcEl.style.stroke = s.energyExhausted ? '#ff476c' : '#5ce6ff';

    const domainPct = Math.max(0, Math.min(100, s.domainGauge));
    this.gojoDomainFillEl.style.width = `${domainPct.toFixed(1)}%`;
    this.gojoDomainTextEl.textContent = domainPct >= 100 ? '就绪 100%' : `${Math.floor(domainPct)}%`;
  }

  private updateSkillDock(s: HudSnapshot): void {
    for (const slot of this.skillSlots) {
      const id = slot.def.id;
      const isActive =
        (id === 'INFINITY' && (s.infinityActive || s.activeGesture === 'INFINITY')) ||
        (id === 'BLUE' && s.activeGesture === 'BLUE') ||
        (id === 'RED' && s.activeGesture === 'RED') ||
        (id === 'PURPLE' && (s.activeGesture === 'PURPLE_CHARGE' || s.activeGesture === 'PURPLE_FIRE')) ||
        (id === 'UNLIMITED_VOID' && s.activeGesture === 'UNLIMITED_VOID') ||
        (id === 'DASH' && (s.activeGesture === 'DASH_LEFT' || s.activeGesture === 'DASH_RIGHT'));

      const cdRemaining = slot.def.cooldownKey ? s.cooldowns[slot.def.cooldownKey] : 0;
      const onCooldown = cdRemaining > 0.05;

      slot.el.classList.toggle('active', isActive);
      slot.el.classList.toggle('on-cooldown', onCooldown);

      if (onCooldown) {
        slot.cdBadge.textContent = `${cdRemaining.toFixed(1)}s`;
        slot.cdBadge.classList.remove('hidden');
      } else {
        slot.cdBadge.classList.add('hidden');
      }

      const chargePct = isActive
        ? Math.max(id === 'INFINITY' ? 100 : 12, Math.min(100, s.chargeProgress * 100))
        : 0;
      slot.chargeFill.style.width = `${chargePct.toFixed(1)}%`;
    }
  }

  private updateBossHud(s: HudSnapshot): void {
    this.bossNameEl.textContent = s.bossName || '两面宿傩（伏黑惠）';
    this.bossPhaseEl.textContent = PHASE_LABELS[s.bossPhase];

    const hpRatio = s.bossMaxHp > 0 ? Math.max(0, Math.min(1, s.bossHp / s.bossMaxHp)) : 0;
    this.bossHpFillEl.style.width = `${(hpRatio * 100).toFixed(1)}%`;
    this.bossHpTextEl.textContent = `${Math.max(0, Math.ceil(s.bossHp))} / ${s.bossMaxHp}`;

    // Show Mahoraga wheel indicator in Phase 2 & 3 (or whenever any stacks exist)
    const showWheel =
      s.bossPhase >= 2 || s.adaptation.blueStacks > 0 || s.adaptation.redStacks > 0;
    this.mahoragaBarEl.classList.toggle('hidden', !showWheel);
    if (showWheel) {
      const deg = (s.adaptation.wheelAngle * 180) / Math.PI;
      this.wheelSvgEl.style.transform = `rotate(${deg.toFixed(1)}deg)`;

      this.bluePips.forEach((pip, idx) => {
        pip.classList.toggle('filled', idx < s.adaptation.blueStacks);
      });
      this.redPips.forEach((pip, idx) => {
        pip.classList.toggle('filled', idx < s.adaptation.redStacks);
      });
      this.blueAdaptedBadge.classList.toggle('hidden', !s.adaptation.adaptedBlue);
      this.redAdaptedBadge.classList.toggle('hidden', !s.adaptation.adaptedRed);
    }
  }

  private updateAlerts(s: HudSnapshot): void {
    const stage = s.stage;

    // 1. Prologue 223 calibration panel
    const showPrologue = stage === 'PROLOGUE';
    this.prologuePanelEl.classList.toggle('hidden', !showPrologue);
    if (showPrologue) {
      const stepNum = Math.max(1, Math.min(3, s.prologueStep ?? 1));
      this.prologueStepEl.textContent = `第 223 话 · 手势校准 ${stepNum} / 3`;
      this.prologuePromptEl.textContent =
        s.prologuePrompt || '面向摄像头结印施法（或使用键盘 Q / E / R 完成校准）';
      const pct = Math.max(0, Math.min(100, (s.prologueProgress ?? 0) * 100));
      this.prologueFillEl.style.width = `${pct.toFixed(1)}%`;
    }

    // 2. Domain Clash tension bar
    const showClash = stage === 'DOMAIN_CLASH';
    this.domainClashPanelEl.classList.toggle('hidden', !showClash);
    if (showClash) {
      const prog = Math.max(0, Math.min(1, s.domainClashProgress ?? 0.5));
      this.domainClashVoidFill.style.width = `${(prog * 100).toFixed(1)}%`;
      this.domainClashTimerEl.textContent = `${Math.max(0, s.domainClashTimeLeft ?? 0).toFixed(1)}s`;
    }

    // 3. World Slash urgent warning
    const showWorldSlash = stage === 'WORLD_SLASH_QTE';
    this.worldSlashPanelEl.classList.toggle('hidden', !showWorldSlash);
    if (showWorldSlash) {
      const words = BATTLE_BALANCE.sukuna.phase3.chantWords;
      const chantIdx = Math.max(0, Math.min(words.length - 1, s.worldSlashChantIndex ?? words.length - 1));
      this.worldSlashChantEl.textContent = words.slice(0, chantIdx + 1).join(' · ');

      const maxWindow = BATTLE_BALANCE.sukuna.phase3.worldSlashDodgeWindowSec;
      const left = Math.max(0, s.worldSlashTimeLeft ?? maxWindow);
      const ratio = Math.max(0, Math.min(1, left / maxWindow));
      this.worldSlashTimerFill.style.width = `${(ratio * 100).toFixed(1)}%`;
    }

    // 4. Generic tactical alert (VOID_STUN / SHRINE_STORM / FINAL_COUNTER / warningText / statusMessage)
    let alertMessage: string | null = null;
    let isDanger = false;

    if (!showPrologue && !showClash && !showWorldSlash) {
      if (stage === 'FINAL_COUNTER') {
        const left = s.finalCounterTimeLeft ?? 0;
        alertMessage = `世界斩已闪避！宿傩大硬直 — 轰出「虚式·茈」或「无量空处」终结！（${left.toFixed(1)}s）`;
      } else if (stage === 'VOID_STUN') {
        alertMessage = '领域展开「无量空处」压制成功！宿傩定身中 — 全力输出！';
      } else if (stage === 'SHRINE_STORM') {
        alertMessage = '伏魔御厨子斩击暴雨！持续瞬移或以不可侵硬扛！';
        isDanger = true;
      } else if (s.warningText) {
        alertMessage = s.warningText;
        isDanger = true;
      } else if (s.statusMessage) {
        alertMessage = s.statusMessage;
      }
    }

    if (alertMessage) {
      this.genericAlertEl.textContent = alertMessage;
      this.genericAlertEl.classList.toggle('danger', isDanger);
      this.genericAlertEl.classList.remove('hidden');
    } else {
      this.genericAlertEl.classList.add('hidden');
    }

    // 5. Voice Chant 120% golden toast
    if (s.activeChantBuff) {
      const pct = Math.round(s.activeChantBuff.multiplier * 100);
      this.chantToastEl.textContent = `⚡ 咏唱增幅 ${pct}% · 「${s.activeChantBuff.keyword}」`;
      this.chantToastEl.classList.remove('hidden');
    } else {
      this.chantToastEl.classList.add('hidden');
    }
  }

  private updateTelemetry(s: HudSnapshot): void {
    const parts: string[] = [];
    if (typeof s.fps === 'number') {
      parts.push(`${Math.round(s.fps)} FPS`);
    }
    if (typeof s.destroyedBlocks === 'number') {
      parts.push(`摧毁建筑块 ${s.destroyedBlocks}`);
    }
    parts.push(s.controlMode === 'CAMERA' ? '体感模式' : s.controlMode === 'HYBRID' ? '体感+键盘' : '键盘模式');
    this.telemetryEl.textContent = parts.join('  |  ');
  }

  private renderEndStats(target: HTMLDivElement, s: HudSnapshot): void {
    const stats: BattleSummaryStats = this.externalStats ?? {
      elapsedSec: this.finalElapsedSec || 1,
      destroyedBlocks: Math.max(this.peakDestroyedBlocks, s.destroyedBlocks ?? 0),
      gojoHpRemaining: Math.max(0, Math.round(s.gojoHp)),
      controlMode: s.controlMode,
    };

    const mins = Math.floor(stats.elapsedSec / 60);
    const secs = Math.floor(stats.elapsedSec % 60);
    const timeStr = mins > 0 ? `${mins}分${secs.toString().padStart(2, '0')}秒` : `${secs}秒`;
    const modeStr =
      stats.controlMode === 'CAMERA' ? '手势体感' : stats.controlMode === 'HYBRID' ? '体感+键盘' : '键盘模式';

    target.innerHTML = `
      <div class="stat-chip"><span>决战用时</span><strong>${timeStr}</strong></div>
      <div class="stat-chip"><span>摧毁新宿建筑</span><strong>${stats.destroyedBlocks} 区块</strong></div>
      <div class="stat-chip"><span>五条悟剩余生命</span><strong>${stats.gojoHpRemaining}%</strong></div>
      <div class="stat-chip"><span>操控方式</span><strong>${modeStr}</strong></div>
    `;
  }

  private setPipCollapsed(collapsed: boolean): void {
    this.pipCollapsed = collapsed;
    this.pipWrapperEl.classList.toggle('collapsed', this.pipCollapsed);
    this.pipToggleLabelEl.textContent = this.pipCollapsed ? '展开 ▴' : '收起 ▾';
  }

  private makePillButton(label: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hud-pill-btn';
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
  }

  private injectScopedStyles(): void {
    if (document.getElementById('six-eyes-hud-extra-styles')) return;
    const style = document.createElement('style');
    style.id = 'six-eyes-hud-extra-styles';
    style.textContent = `
      .six-eyes-vignette.void-active {
        box-shadow: inset 0 0 110px rgba(244, 249, 255, 0.55), inset 0 0 40px rgba(184, 77, 255, 0.45);
      }
      .six-eyes-telemetry {
        position: fixed;
        top: 18px;
        left: 18px;
        font-family: var(--font-mono);
        font-size: 0.72rem;
        letter-spacing: 0.06em;
        color: rgba(186, 238, 255, 0.75);
        background: rgba(6, 12, 24, 0.58);
        border: 1px solid rgba(92, 230, 255, 0.22);
        border-radius: 999px;
        padding: 5px 12px;
        pointer-events: none;
      }
      .reticle-charge-svg {
        position: absolute;
        inset: 0;
        width: 58px;
        height: 58px;
        transform: rotate(-90deg);
      }
      .reticle-charge-arc {
        fill: none;
        stroke: #5ce6ff;
        stroke-width: 3;
        stroke-linecap: round;
        transition: stroke-dashoffset 45ms linear;
      }
      .reticle-center-dot {
        position: absolute;
        left: 50%;
        top: 50%;
        width: 6px;
        height: 6px;
        border-radius: 50%;
        transform: translate(-50%, -50%);
        background: #5ce6ff;
        box-shadow: 0 0 8px #5ce6ff;
      }
      .reticle-gesture-label {
        position: absolute;
        top: 64px;
        left: 50%;
        transform: translateX(-50%);
        white-space: nowrap;
        font-size: 0.74rem;
        font-weight: 700;
        letter-spacing: 0.1em;
        text-shadow: 0 2px 8px rgba(0, 0, 0, 0.95);
      }
      .boss-header-right {
        display: inline-flex;
        align-items: center;
        gap: 10px;
      }
      .boss-hp-text {
        font-family: var(--font-mono);
        font-size: 0.76rem;
        color: rgba(255, 214, 224, 0.85);
      }
      .mahoraga-wheel-svg {
        transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1);
        filter: drop-shadow(0 0 8px rgba(245, 200, 76, 0.65));
      }
      .adapt-group {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .adapt-label {
        font-family: var(--font-display);
        font-weight: 700;
        font-size: 0.8rem;
      }
      .adapt-label.blue { color: #60a5fa; }
      .adapt-label.red { color: #fb7185; }
      .adapt-badge {
        font-size: 0.68rem;
        font-weight: 700;
        padding: 1px 7px;
        border-radius: 999px;
        background: rgba(245, 200, 76, 0.22);
        border: 1px solid #f5c84c;
        color: #fde68a;
      }
      .prologue-panel {
        top: 13%;
        width: min(560px, 88vw);
        pointer-events: auto;
      }
      .prologue-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 8px;
        font-size: 0.78rem;
        color: var(--six-eyes-cyan);
        letter-spacing: 0.12em;
      }
      .prologue-skip-btn {
        background: rgba(92, 230, 255, 0.14);
        border: 1px solid rgba(92, 230, 255, 0.45);
        color: #e0f7ff;
        border-radius: 999px;
        padding: 3px 10px;
        font-size: 0.72rem;
        cursor: pointer;
      }
      .prologue-skip-btn:hover {
        background: rgba(92, 230, 255, 0.28);
      }
      .prologue-prompt-text {
        font-family: var(--font-display);
        font-size: 1.12rem;
        font-weight: 700;
        margin-bottom: 10px;
      }
      .prologue-progress-track {
        height: 6px;
        background: rgba(92, 230, 255, 0.18);
        border-radius: 999px;
        overflow: hidden;
      }
      .prologue-progress-fill {
        height: 100%;
        background: linear-gradient(90deg, #1e90ff 0%, #5ce6ff 60%, #c084fc 100%);
        transition: width 80ms linear;
      }
      .domain-clash-panel {
        top: 17%;
        width: min(580px, 88vw);
        border-color: #c084fc;
        box-shadow: 0 0 36px rgba(184, 77, 255, 0.45);
      }
      .clash-title-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-family: var(--font-display);
        font-weight: 900;
        font-size: 1.05rem;
        margin-bottom: 8px;
      }
      .clash-side-void { color: #bae6fd; text-shadow: 0 0 12px #5ce6ff; }
      .clash-side-shrine { color: #fda4af; text-shadow: 0 0 12px #d91438; }
      .clash-timer {
        font-family: var(--font-mono);
        font-size: 0.9rem;
        color: #ffffff;
      }
      .clash-bar-track {
        height: 14px;
        border-radius: 999px;
        overflow: hidden;
        background: linear-gradient(90deg, #7f1d1d 0%, #d91438 100%);
        border: 1px solid rgba(255, 255, 255, 0.45);
        margin-bottom: 8px;
      }
      .clash-bar-void {
        height: 100%;
        background: linear-gradient(90deg, #38bdf8 0%, #f4f9ff 100%);
        box-shadow: 4px 0 14px #ffffff;
        transition: width 70ms linear;
      }
      .clash-hint {
        font-size: 0.84rem;
        color: #e0f2fe;
      }
      .world-slash-panel {
        top: 17%;
        width: min(580px, 90vw);
        background: rgba(24, 4, 14, 0.9);
      }
      .world-slash-chant {
        font-family: var(--font-display);
        font-size: 1.25rem;
        font-weight: 900;
        letter-spacing: 0.24em;
        color: #fda4af;
        margin-bottom: 4px;
      }
      .world-slash-alert {
        font-size: 1.14rem;
        font-weight: 900;
        color: #ff2e55;
        text-shadow: 0 0 16px rgba(255, 46, 85, 0.85);
        margin-bottom: 4px;
      }
      .world-slash-sub {
        font-size: 0.8rem;
        color: #fde68a;
        margin-bottom: 8px;
      }
      .world-slash-timer-track {
        height: 7px;
        background: rgba(255, 46, 85, 0.2);
        border-radius: 999px;
        overflow: hidden;
      }
      .world-slash-timer-fill {
        height: 100%;
        background: linear-gradient(90deg, #ff2e55 0%, #c084fc 100%);
      }
      .generic-alert {
        top: 17%;
        font-weight: 700;
        letter-spacing: 0.06em;
      }
      .chant-buff-toast {
        position: fixed;
        top: 29%;
        left: 50%;
        transform: translateX(-50%);
        padding: 7px 20px;
        border-radius: 999px;
        background: linear-gradient(135deg, rgba(245, 200, 76, 0.24), rgba(180, 120, 15, 0.32));
        border: 1px solid #f5c84c;
        color: #fef08a;
        font-family: var(--font-display);
        font-weight: 800;
        letter-spacing: 0.12em;
        box-shadow: 0 0 24px rgba(245, 200, 76, 0.55);
        pointer-events: none;
      }
      .ce-label-wrap {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .ce-exhausted-tag {
        color: #ff6b8b;
        font-weight: 800;
        animation: danger-pulse 350ms ease-in-out infinite alternate;
      }
      .skill-cd-badge {
        position: absolute;
        top: 4px;
        right: 6px;
        font-family: var(--font-mono);
        font-size: 0.66rem;
        color: #fde68a;
      }
      .skill-charge-track {
        width: 100%;
        height: 3px;
        margin-top: 3px;
        background: rgba(255, 255, 255, 0.1);
        border-radius: 2px;
        overflow: hidden;
      }
      .skill-charge-fill {
        height: 100%;
        width: 0%;
        background: var(--slot-color, var(--six-eyes-cyan));
        transition: width 50ms linear;
      }
      .title-status-pills {
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        gap: 10px;
        margin-bottom: 20px;
      }
      .pip-gesture-tag {
        position: absolute;
        left: 6px;
        bottom: 6px;
        padding: 2px 8px;
        border-radius: 4px;
        font-size: 0.68rem;
        font-weight: 700;
        background: rgba(4, 8, 16, 0.78);
        border: 1px solid rgba(92, 230, 255, 0.3);
      }
      .gesture-guide-drawer {
        position: fixed;
        top: 62px;
        right: 18px;
        width: min(360px, 90vw);
        padding: 14px 16px;
        background: rgba(6, 12, 26, 0.94);
        border: 1px solid var(--six-eyes-cyan);
        border-radius: 10px;
        box-shadow: 0 16px 36px rgba(0, 0, 0, 0.7), 0 0 24px rgba(92, 230, 255, 0.22);
        pointer-events: auto;
        z-index: 45;
      }
      .guide-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-family: var(--font-display);
        font-weight: 800;
        color: var(--six-eyes-cyan);
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid rgba(92, 230, 255, 0.22);
      }
      .guide-close-btn {
        background: transparent;
        border: none;
        color: #e0f2fe;
        font-size: 1rem;
        cursor: pointer;
      }
      .guide-list {
        display: flex;
        flex-direction: column;
        gap: 8px;
        font-size: 0.8rem;
        line-height: 1.45;
        color: rgba(230, 245, 255, 0.88);
      }
      .manga-panel-card {
        max-width: 680px;
        width: 92vw;
        padding: 36px 32px;
        background:
          radial-gradient(circle, rgba(6, 10, 20, 0.08) 1px, transparent 1px) 0 0 / 10px 10px,
          #f8fbff;
        border: 5px solid #060912;
        box-shadow: 12px 12px 0 #060912, 0 0 60px rgba(92, 230, 255, 0.5);
        color: #060912;
      }
      .manga-chapter-stamp {
        font-family: var(--font-mono);
        font-size: 0.78rem;
        letter-spacing: 0.25em;
        color: #0f172a;
        margin-bottom: 10px;
      }
      .victory-quote-jp {
        font-family: var(--font-display);
        font-size: 1.5rem;
        font-weight: 800;
        letter-spacing: 0.35em;
        color: #0f172a;
        margin-bottom: 10px;
      }
      .victory-sub {
        font-size: 0.96rem;
        color: #334155;
        margin-bottom: 22px;
      }
      .victory-secondary {
        color: #060912 !important;
        background: rgba(6, 9, 18, 0.08) !important;
        border-color: #060912 !important;
      }
      .airport-boarding-card {
        max-width: 660px;
        width: 92vw;
        padding: 34px 30px;
        background: rgba(14, 12, 22, 0.92);
        border: 1px solid rgba(255, 70, 105, 0.55);
        border-top: 5px solid #ff2e55;
        border-radius: 10px;
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.75);
      }
      .airport-tag {
        font-family: var(--font-mono);
        font-size: 0.78rem;
        letter-spacing: 0.22em;
        color: #fda4af;
        margin-bottom: 10px;
      }
      .defeat-title {
        font-family: var(--font-display);
        font-size: clamp(2rem, 4.5vw, 3.2rem);
        font-weight: 900;
        letter-spacing: 0.18em;
        margin-bottom: 12px;
      }
      .defeat-quote {
        font-family: var(--font-display);
        font-size: 1rem;
        line-height: 1.7;
        color: rgba(255, 226, 234, 0.88);
        margin-bottom: 14px;
      }
      .airport-tip {
        font-size: 0.82rem;
        color: #fde68a;
        background: rgba(245, 200, 76, 0.1);
        border: 1px solid rgba(245, 200, 76, 0.35);
        border-radius: 6px;
        padding: 8px 12px;
        margin-bottom: 20px;
      }
      .battle-stats-strip {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
        gap: 10px;
        margin-bottom: 24px;
      }
      .stat-chip {
        padding: 10px;
        border-radius: 6px;
        background: rgba(10, 18, 36, 0.14);
        border: 1px solid currentColor;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .stat-chip span {
        font-size: 0.72rem;
        opacity: 0.75;
      }
      .stat-chip strong {
        font-family: var(--font-mono);
        font-size: 0.98rem;
      }
    `;
    document.head.appendChild(style);
  }
}
