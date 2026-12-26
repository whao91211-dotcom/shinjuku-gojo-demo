/**
 * Combat balance, Boss 3-phase parameters, Mahoraga adaptation,
 * World Slash QTE timings, and destruction physics constants
 * matching Sections 4, 6, and 7 of the Shinjuku Gojo Demo design spec.
 */
export const BATTLE_BALANCE = {
  gojo: {
    maxHp: 100,
    maxCursedEnergy: 100,
    energyRegenPerSec: 14,
    infinityDrainPerSec: 22,
    /** Cursed energy exhaustion lockout when hitting 0 (2.0s). */
    exhaustedDurationSec: 2.0,
    /** Window before impact that counts as a Perfect Infinity parry (0.28s). */
    perfectInfinityWindowSec: 0.28,
    perfectInfinityEnergyRefund: 18,
    perfectInfinityDomainGain: 16,
    dashEnergyCost: 10,
    dashDodgeEnergyRefund: 22,
    dashDodgeDomainGain: 18,
    dashInvulnSec: 0.35,
    dashCooldownSec: 0.8,
    orbitDashAngleRad: 0.68,
  },

  spells: {
    blue: {
      damage: 42,
      energyCost: 16,
      cooldownSec: 1.4,
      speed: 38,
      radius: 4.5,
      pullRadius: 25,
      lifetimeSec: 3.2,
      destructionStrength: 28,
      domainGain: 8,
    },
    red: {
      damage: 64,
      energyCost: 22,
      cooldownSec: 2.0,
      speed: 62,
      radius: 3.4,
      blastRadius: 22,
      lifetimeSec: 2.4,
      destructionStrength: 54,
      domainGain: 10,
    },
    purple: {
      damage: 185,
      energyCost: 42,
      cooldownSec: 6.5,
      speed: 44,
      radius: 7.5,
      eraseRadius: 14,
      lifetimeSec: 3.8,
      destructionStrength: 120,
      domainGain: 18,
      /** Hollow Purple pierces Mahoraga adaptation and causes heavy stagger. */
      staggerDurationSec: 1.6,
    },
    purple200Prologue: {
      damage: 0,
      speed: 52,
      radius: 10.5,
      eraseRadius: 20,
      lifetimeSec: 4.2,
      destructionStrength: 180,
    },
    unlimitedVoid: {
      energyCost: 35,
      cooldownSec: 16.0,
      domainGaugeRequired: 100,
      stunDurationSec: 4.0,
    },
  },

  sukuna: {
    maxHp: 1000,
    /** P1 -> P2 transition at <= 70% HP. */
    phase2ThresholdRatio: 0.7,
    /** P2 -> P3 transition at <= 25% HP. */
    phase3ThresholdRatio: 0.25,

    phase1: {
      dismantleDamage: 10,
      dismantleSpeed: 54,
      dismantleIntervalSec: 1.9,
      cleaveDamage: 18,
      cleaveDashIntervalSec: 5.5,
      cleaveTelegraphSec: 0.65,
    },

    phase2: {
      dismantleIntervalSec: 1.5,
      cleaveDashIntervalSec: 4.8,
      /** Window for player to sign Unlimited Void when Malevolent Shrine starts (2.8s). */
      domainClashSignWindowSec: 2.8,
      /** Tug-of-war clash spectacle duration (2.0s). */
      domainClashDurationSec: 2.0,
      /** Unlimited Void stun window upon winning clash (4.0s). */
      voidStunDurationSec: 4.0,
      /** Malevolent Shrine slash storm duration upon losing/missing clash (4.5s). */
      shrineStormDurationSec: 4.5,
      shrineStormTickDamage: 6,
      shrineStormTickIntervalSec: 0.45,
      domainCooldownSec: 18.0,
    },

    adaptation: {
      /** 4 wheel ticks to fully adapt to Blue or Red. */
      maxStacks: 4,
      /** Wheel rotates 45 degrees (pi/4) per stack. */
      wheelStepRad: Math.PI / 4,
      /** Adapted technique deals 75% less damage (0.25x). */
      adaptedDamageMultiplier: 0.25,
    },

    phase3: {
      /** Chant sequence before World Cutting Slash. */
      chantWords: ['龙鳞', '反发', '成双之流星'] as readonly string[],
      chantStepSec: 0.72,
      /** Convergence / dodge window (1.2s) — Infinity cannot block! */
      worldSlashDodgeWindowSec: 1.2,
      /** Bullet-time slow-mo after successful dodge (0.5s). */
      dodgeBulletTimeSec: 0.5,
      /** Exposed stagger window for player to finish with Purple / Void. */
      finalCounterWindowSec: 7.0,
      /** Lethal hit damage if player fails to dash away. */
      worldSlashDamage: 9999,
      /** Retry interval if player misses the final counter window. */
      worldSlashRepeatCooldownSec: 8.5,
    },
  },

  voiceChant: {
    /** 120% spell power multiplier when chant matches within +/- 2s. */
    buffMultiplier: 1.2,
    matchWindowSec: 2.0,
    keywords: {
      BLUE: ['苍', '蒼', '顺转', '順転', 'あお', 'ao', 'blue'],
      RED: ['赫', '反转', '反転', 'あか', 'aka', 'red'],
      PURPLE: ['茈', '紫', '虚式', 'むらさき', 'murasaki', 'purple'],
      UNLIMITED_VOID: ['领域展开', '領域展開', '无量空处', '無量空処', 'りょういきてんかい', 'domain'],
      ANY: ['会赢的', '勝つさ', '天上天下', '唯我独尊', '九纲', '偏光', '乌与声明'],
    },
  },

  destruction: {
    maxDebrisPool: 300,
    coreBuildingCount: 14,
    arenaRadius: 90,
    cityExtent: 600,
  },

  vfx: {
    defaultImpactFrames: 3,
    defaultHitStopMs: 80,
    purpleImpactFrames: 4,
    purpleHitStopMs: 110,
    domainClashImpactFrames: 3,
    worldSlashImpactFrames: 4,
  },
} as const;
