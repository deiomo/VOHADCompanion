// Fixed VOHAD numbers. The AI picks verdicts; these tables turn them into results.

export const BATTLE_CLASSES = [
    'NORMAL BATTLE',
    'MINI-BOSS',
    'BOSS',
    'CLIMAX BATTLE',
    'BATTLE OF HOPES AND DREAMS',
];

export const MAX_COMPANIONS = 3;
export const KILLS_PER_LV = 3;
export const HP_PER_LV = 4;
export const DEFAULT_PC_MAX_HP = 20;
export const DEFAULT_CURRENCY = 'G';

/**
 * How much enemies grow per LV above 1, by class: max HP and attack damage.
 * Bosses grow faster so they stay dangerous for a high-LV PC.
 */
export const ENEMY_GROWTH_PER_LV = {
    'NORMAL BATTLE': { hp: 0.1, attack: 0 },
    'MINI-BOSS': { hp: 0.15, attack: 0.03 },
    'BOSS': { hp: 0.2, attack: 0.05 },
    'CLIMAX BATTLE': { hp: 0.2, attack: 0.05 },
    'BATTLE OF HOPES AND DREAMS': { hp: 0.2, attack: 0.05 },
};

/** Enemy max HP range at LV 1, scaled up by the party's LV. */
export const ENEMY_HP = {
    'NORMAL BATTLE': [10, 20],
    'MINI-BOSS': [30, 45],
    'BOSS': [60, 90],
    'CLIMAX BATTLE': [80, 110],
    'BATTLE OF HOPES AND DREAMS': [120, 160],
};

export const ENEMY_SIZE = { weak: 0.6, normal: 1, strong: 1.4, horde: 2 };

/** Share of the target's max HP before LV bonuses that one enemy attack deals on a full hit. */
export const ATTACK_POWER = {
    'NORMAL BATTLE': 0.2,
    'MINI-BOSS': 0.3,
    'BOSS': 0.5,
    'CLIMAX BATTLE': 0.5,
    'BATTLE OF HOPES AND DREAMS': 0.7,
};

export const REWARD_MULTIPLIER = {
    'NORMAL BATTLE': 1,
    'MINI-BOSS': 2,
    'BOSS': 3,
    'CLIMAX BATTLE': 3,
    'BATTLE OF HOPES AND DREAMS': 3,
};

/** Chance (on 1d100) that a victory drops an item, by class. */
export const ITEM_DROP_CHANCE = {
    'NORMAL BATTLE': 30,
    'MINI-BOSS': 60,
    'BOSS': 100,
    'CLIMAX BATTLE': 100,
    'BATTLE OF HOPES AND DREAMS': 100,
};

/** A healing item from the story heals at most this share of the PC's max HP (at least MIN_ITEM_HEAL_CAP). */
export const ITEM_HEAL_CAP = 0.5;
export const MIN_ITEM_HEAL_CAP = 4;

/** FIGHT damage is (1d6 + attack) times this. */
export const FIGHT_VERDICTS = { miss: 0, glancing: 0.5, hit: 1, critical: 1.5 };

/** ACT MERCY gain range for each verdict. */
export const ACT_VERDICTS = {
    check: [0, 0],
    ineffective: [0, 0],
    minor: [5, 15],
    meaningful: [20, 40],
    breakthrough: [50, 100],
    hostile: [-20, -5],
};

/**
 * Highest MERCY one solo ACT can add, by class and verdict. null = no cap.
 * A Team ACT may add TEAM_CAP_MULTIPLIER times the solo cap for its verdict.
 */
export const MERCY_CAPS = {
    'NORMAL BATTLE': { minor: null, meaningful: null, breakthrough: null },
    'MINI-BOSS': { minor: 10, meaningful: 25, breakthrough: 50 },
    'BOSS': { minor: 5, meaningful: 10, breakthrough: 15 },
    'CLIMAX BATTLE': { minor: 0, meaningful: 0, breakthrough: 0 },
    'BATTLE OF HOPES AND DREAMS': { minor: 5, meaningful: 10, breakthrough: 15 },
};
export const TEAM_CAP_MULTIPLIER = 2;

/** Statuses multiply MERCY gain after the cap, but together by at most this much. */
export const MAX_MERCY_STATUS_BONUS = 2;

/** Damage multiplier for each defense verdict. */
export const DEFENSE_VERDICTS = { full: 1, glancing: 0.5, clean: 0, counter: 0 };

export const PARTY_BUFFS = ['INSPIRED', 'BRACED', 'FOCUSED'];
export const PARTY_DEBUFFS = ['BOUND', 'RATTLED', 'BURNING', 'POISONED', 'EXHAUSTED'];
export const ENEMY_STATUSES = ['OFF-BALANCE', 'DISTRACTED', 'FEAR', 'FLUSTERED', 'CHARMED', 'TIRED', 'ENRAGED', 'CONFUSED', 'BOUND', 'GUARDED', 'BURNING', 'POISONED'];
export const TICK_STATUSES = ['BURNING', 'POISONED'];
export const TICK_DAMAGE = [2, 4];

/** A CONFUSED enemy's attack each round: chance to miss everyone, hit itself or hit another enemy (else it attacks normally). */
export const CONFUSED_ODDS = { miss: 0.3, self: 0.2, ally: 0.2 };
/** A wild hit takes this share of the target's max HP (never below 1 HP). */
export const CONFUSED_DAMAGE = [0.1, 0.2];

/** Defenses remembered per fight (the engine block shows the last 3 per member). */
export const DEFENSE_LOG_SIZE = 12;

/** Classes a random encounter may be; a stronger fight starting at the same time is the story's own. */
export const RANDOM_ENCOUNTER_CLASSES = ['NORMAL BATTLE', 'MINI-BOSS'];
export const MAX_STATUS_TURNS = 3;

export function lvForKills(kills) {
    return 1 + Math.floor(Math.max(0, kills) / KILLS_PER_LV);
}

/** FIGHT attack: LV makes the PC much stronger; companions grow more slowly. */
export function fightPower(lv, isPc = true) {
    return 3 + (isPc ? 3 : 2) * (lv - 1);
}

export function lvAtmosphere(lv) {
    if (lv >= 20) return 'Genocide';
    if (lv >= 13) return 'Desolation';
    if (lv >= 9) return 'Dread';
    if (lv >= 5) return 'Tainted';
    if (lv >= 2) return 'Unease';
    return 'Hopes & Dreams';
}

/** Reads loose AI wording into one key of a verdict table. */
export function normalizeVerdict(value, table, fallback) {
    const key = String(value ?? '').toLowerCase().replace(/[^a-z]/g, '');
    if (key in table) return key;
    const aliases = {
        partial: 'glancing', graze: 'glancing', weak: 'glancing',
        crit: 'critical', strong: 'critical',
        fullhit: 'full', hitfull: 'full', direct: 'full',
        cleanavoid: 'clean', avoid: 'clean', negate: 'clean', dodged: 'clean', blocked: 'clean',
        creativecounter: 'counter', creative: 'counter',
        none: 'ineffective', noeffect: 'ineffective', zero: 'ineffective',
        small: 'minor', positive: 'minor', minorpositive: 'minor',
        good: 'meaningful', major: 'meaningful',
        huge: 'breakthrough',
        negative: 'hostile', bad: 'hostile',
    };
    const alias = aliases[key];
    return alias && alias in table ? alias : fallback;
}

export function normalizeClass(value) {
    const text = String(value ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
    if (BATTLE_CLASSES.includes(text)) return text;
    if (/HOPE/.test(text)) return 'BATTLE OF HOPES AND DREAMS';
    if (/CLIMAX/.test(text)) return 'CLIMAX BATTLE';
    if (/MINI/.test(text)) return 'MINI-BOSS';
    if (/BOSS/.test(text)) return 'BOSS';
    return 'NORMAL BATTLE';
}
