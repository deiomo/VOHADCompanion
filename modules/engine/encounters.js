// Random encounters rolled in code instead of by the AI: the chance, the rest after a fight,
// the number of foes and an optional theme and gender are picked here, and the AI is only
// told to start a fight when the roll hits. Pure (no SillyTavern imports), so it's tested.

/** The presets' old frequency prompts, as modes. `cooldown` counts story replies after a fight. */
export const ENCOUNTER_MODES = {
    normal: { chance: 30, anywhere: false, cooldown: 2, interrupt: false },
    anywhere: { chance: 30, anywhere: true, cooldown: 1, interrupt: true },
    chaos: { chance: 50, anywhere: false, cooldown: 0, interrupt: false },
};

export const ENCOUNTER_DEFAULTS = {
    mode: 'anywhere', // off | normal | anywhere | chaos | custom
    chance: 30,
    anywhere: true,
    cooldown: 1,
    themes: '',
    pickGender: false,
};

/** Foe counts, weighted like the presets' old {{random}} lists (8 : 4 : 3 : 1). */
export const FOE_COUNTS = [
    { text: '1 enemy', weight: 8 },
    { text: '2 enemies', weight: 4 },
    { text: '3 enemies', weight: 3 },
    { text: 'a horde (5+ foes fought as one enemy, "size":"horde")', weight: 1 },
];

/** How many replies the AI may hold a rolled encounter (for a scene it shouldn't break). */
export const HOLD_REPLIES = 2;

const clampInt = (value, min, max, fallback) => {
    const number = Math.round(Number(value));
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};

/**
 * "one per line", with an optional weight at the end: "Vanilla x25". Blank lines and lines
 * starting with # are skipped.
 * @returns {{text: string, weight: number}[]}
 */
export function parseWeightedList(text) {
    const out = [];
    for (const raw of String(text ?? '').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const match = line.match(/^(.*?)\s+[x×]\s*(\d+)$/i);
        const item = (match ? match[1] : line).replace(/[\r\n<>]+/g, ' ').trim().slice(0, 120);
        if (!item) continue;
        out.push({ text: item, weight: match ? clampInt(match[2], 1, 1000, 1) : 1 });
    }
    return out;
}

export function pickWeighted(list, rng) {
    const total = list.reduce((sum, entry) => sum + entry.weight, 0);
    if (!total) return null;
    let point = rng() * total;
    for (const entry of list) {
        point -= entry.weight;
        if (point < 0) return entry.text;
    }
    return list[list.length - 1].text;
}

/**
 * Settings → the rules replayChat uses, or null when random encounters are off.
 * @param {object} [settings] the engine's `encounters` settings
 */
export function resolveEncounterRules(settings) {
    const s = { ...ENCOUNTER_DEFAULTS, ...(settings ?? {}) };
    if (s.mode === 'off') return null;
    const base = s.mode === 'custom'
        ? {
            chance: clampInt(s.chance, 0, 100, ENCOUNTER_DEFAULTS.chance),
            anywhere: Boolean(s.anywhere),
            cooldown: clampInt(s.cooldown, 0, 50, ENCOUNTER_DEFAULTS.cooldown),
            interrupt: Boolean(s.anywhere),
        }
        : ENCOUNTER_MODES[s.mode] ?? ENCOUNTER_MODES.anywhere;
    return { ...base, themes: parseWeightedList(s.themes), pickGender: Boolean(s.pickGender) };
}

/** One d100 roll and, on a hit, what the encounter is. */
export function rollEncounter(rules, rng) {
    const roll = 1 + Math.floor(rng() * 100);
    const result = { roll, hit: roll <= rules.chance };
    if (!result.hit) return result;
    result.foes = pickWeighted(FOE_COUNTS, rng);
    result.gender = rules.pickGender ? (rng() < 0.5 ? 'male' : 'female') : null;
    result.theme = rules.themes.length ? pickWeighted(rules.themes, rng) : null;
    return result;
}

/**
 * The engine block's line for a rolled encounter, or '' when there is none or the place
 * is known to be safe in a dangerous-places-only mode.
 * @param {object|null} pending state.encounter.pending
 * @param {'Safe'|'Dangerous'|string|null} zone from World Trackers, when they run
 */
export function encounterLine(pending, zone = null) {
    if (!pending) return '';
    const safe = /safe/i.test(zone ?? '');
    const dangerous = /danger/i.test(zone ?? '');
    if (!pending.anywhere && safe) return '';
    const parts = [`RANDOM ENCOUNTER: start a fight in this reply with ${pending.foes}`];
    if (pending.gender) parts.push(`; the foe is ${pending.gender}`);
    if (pending.theme) parts.push(`; the encounter's theme is "${pending.theme}" (keep it for the whole fight)`);
    parts.push('. Make the foes fit the place and the moment, then write VOHD_ENCOUNTER and VOHD_ENV.');
    if (!pending.anywhere && !dangerous) {
        parts.push(' Only if the PC is somewhere dangerous (public areas, streets, wilderness, travel); somewhere safe (home, private rooms, sanctuaries), skip it.');
    }
    if (pending.interrupt) parts.push(' It may interrupt conversations and emotional scenes.');
    else if ((pending.waited ?? 0) >= HOLD_REPLIES - 1) parts.push(' It was already held for a scene once, so start it now.');
    else parts.push(' If it would break a major emotional scene or an active conversation, hold it: you will be asked again next reply.');
    return parts.join('');
}
