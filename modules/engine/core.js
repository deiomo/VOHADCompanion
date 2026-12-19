// VOHAD combat engine: replays the chat's VOHD tags into one authoritative game state.
// Pure module (no SillyTavern imports) so it can be tested in Node.

import * as R from './rules.js';
import { replayMessages } from '../replay.js';
import { HOLD_REPLIES, rollEncounter } from './encounters.js';
import { isSystemMessage, nameKey, textOf } from './text.js';

export const TAG_NAMES = [
    'ENCOUNTER', 'OPTIONS', 'FIGHT', 'ACT', 'ITEM', 'SPARE', 'SKIP', 'ATTACK', 'DEFEND', 'END',
    'STATUS', 'GIVE', 'TAKE', 'GOLD', 'HP', 'KILL', 'JOIN', 'LEAVE', 'SETUP', 'ENV',
];

const COMMENT_TAG = /<!--\s*VOHD_[A-Z_]+\b[\s\S]*?-->/g;
const LINE_TAG = /^[ \t]*\[?VOHD_([A-Z_]+)[ \t]*(\{.*\})[ \t]*\]?[ \t]*$/gm;
const GAME_OVER = /<!--\s*game_over\s*-->/i;
const PC_ALIASES = new Set(['you', 'pc', 'player', 'user', 'me', '{{user}}']);

// ---------- parsing ----------

function parseJsonLoose(body) {
    const text = String(body ?? '').trim();
    if (!text) return {};
    const attempts = [
        text,
        text.replace(/[“”]/g, '"').replace(/[‘’]/g, '\'').replace(/,\s*([}\]])/g, '$1'),
    ];
    for (const attempt of attempts) {
        try {
            const value = JSON.parse(attempt);
            if (value && typeof value === 'object' && !Array.isArray(value)) return value;
        } catch { /* try the next form */ }
    }
    return null;
}

const INNER_TAG = /VOHD_([A-Z_]+)\b/g;

/** Splits one HTML comment that may hold several tags. */
function readComment(body, offset, raw, found) {
    const starts = [];
    INNER_TAG.lastIndex = 0;
    let match;
    while ((match = INNER_TAG.exec(body))) starts.push({ at: match.index, name: match[1].toUpperCase(), len: match[0].length });
    starts.forEach((start, i) => {
        if (!TAG_NAMES.includes(start.name)) return;
        const end = i + 1 < starts.length ? starts[i + 1].at : body.length;
        const json = body.slice(start.at + start.len, end);
        found.push({ name: start.name, data: parseJsonLoose(json), at: offset + start.at, raw: starts.length > 1 ? `VOHD_${start.name}${json}`.trim() : raw });
    });
}

/** Finds every VOHD tag in a message, in the order written. */
export function parseTags(text) {
    const source = String(text ?? '');
    const found = [];
    const covered = [];
    COMMENT_TAG.lastIndex = 0;
    let match;
    while ((match = COMMENT_TAG.exec(source))) {
        covered.push([match.index, match.index + match[0].length]);
        const bodyStart = match[0].indexOf('VOHD_');
        readComment(match[0].slice(bodyStart, -3), match.index + bodyStart, match[0], found);
    }
    LINE_TAG.lastIndex = 0;
    while ((match = LINE_TAG.exec(source))) {
        const at = match.index;
        if (covered.some(([from, to]) => at >= from && at < to)) continue;
        const name = match[1].toUpperCase();
        if (!TAG_NAMES.includes(name)) continue;
        found.push({ name, data: parseJsonLoose(match[2]), at, raw: match[0].trim() });
    }
    if (GAME_OVER.test(source)) {
        found.push({ name: 'GAME_OVER', data: {}, at: source.search(GAME_OVER), raw: '<!-- game_over -->' });
    }
    return found.sort((a, b) => a.at - b.at);
}

// ---------- dice ----------

export function hashString(value) {
    let hash = 2166136261 >>> 0;
    const text = String(value);
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

export function makeRng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const rollInt = (rng, min, max) => min + Math.floor(rng() * (max - min + 1));
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const toInt = (value) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.round(number) : null;
};
const cleanText = (value, max = 60) => textOf(value).replace(/[\r\n<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const norm = nameKey;

// ---------- state ----------

function makeMember(name, maxHp, pc = false) {
    return { name, hp: maxHp, maxHp, lvBonus: 0, statuses: {}, downed: false, pc };
}

export function createState({ pcName = 'You', baseMaxHp = R.DEFAULT_PC_MAX_HP, currency = R.DEFAULT_CURRENCY, noGameOver = false } = {}) {
    const maxHp = clamp(toInt(baseMaxHp) ?? R.DEFAULT_PC_MAX_HP, 1, 999);
    return {
        v: 1,
        currency: cleanText(currency, 20) || R.DEFAULT_CURRENCY,
        gold: 0,
        kills: 0,
        party: [makeMember(cleanText(pcName, 40) || 'You', maxHp, true)],
        inventory: [],
        combat: null,
        gameOver: false,
        hopesUsed: false,
        aftermath: null,
        lastEvents: [],
        usesEngine: false,
        noGameOver: Boolean(noGameOver),
        // Random encounters: story replies since the last fight, and a rolled fight not started yet.
        encounter: { calm: 99, pending: null },
        // Names for the World Trackers' NPC tiers: everyone who ever joined, and random-encounter foes.
        npcLog: { party: [], foes: [] },
    };
}

const NPC_LOG_MAX = 100;

/** Adds a name to one of the npcLog lists (once, newest last, capped). */
function logNpc(state, list, name) {
    const log = state.npcLog?.[list];
    if (!log || !name) return;
    const at = log.findIndex((n) => norm(n) === norm(name));
    if (at >= 0) log.splice(at, 1);
    log.push(name);
    if (log.length > NPC_LOG_MAX) log.splice(0, log.length - NPC_LOG_MAX);
}

// ---------- carrying a campaign into a new chat ----------

/**
 * What carries into a new chat: the party (HP, max HP and LV bonus), items, gold, kills and
 * currency. Only between fights; null during one or after a game over.
 */
export function snapshotState(state) {
    if (!state || state.combat || state.gameOver) return null;
    return {
        v: 1,
        kills: state.kills,
        gold: state.gold,
        currency: state.currency,
        hopesUsed: Boolean(state.hopesUsed),
        party: state.party.map((member) => ({ name: member.name, hp: member.hp, maxHp: member.maxHp, lvBonus: member.lvBonus ?? 0, pc: Boolean(member.pc) })),
        inventory: state.inventory.map((item) => ({ ...item })),
    };
}

/**
 * Starts a chat from a carried snapshot (chat metadata, so it is cleaned like anything else
 * read from a file). The PC keeps this chat's name; the rest comes from the snapshot.
 */
function applyCarry(state, carry) {
    if (!carry || typeof carry !== 'object' || Array.isArray(carry)) return;
    const int = (value, lo, hi, fallback) => {
        const n = toInt(value);
        return n === null ? fallback : clamp(n, lo, hi);
    };
    state.kills = int(carry.kills, 0, 99999, 0);
    state.gold = int(carry.gold, 0, 99999999, 0);
    state.currency = cleanText(carry.currency, 20) || state.currency;
    state.hopesUsed = carry.hopesUsed === true;
    const people = Array.isArray(carry.party) ? carry.party.filter((m) => m && typeof m === 'object') : [];
    const sizeUp = (member, from) => {
        member.maxHp = int(from.maxHp, 1, 9999, member.maxHp);
        member.lvBonus = int(from.lvBonus, 0, member.maxHp - 1, 0);
        // Between fights nobody is down: a carried 0 HP comes back as 1.
        member.hp = int(from.hp, 1, member.maxHp, member.maxHp);
    };
    const pc = people.find((m) => m.pc === true) ?? people[0];
    if (pc) sizeUp(state.party[0], pc);
    for (const raw of people) {
        if (raw === pc || state.party.length > R.MAX_COMPANIONS) continue;
        const name = cleanText(raw.name, 40);
        if (!name || PC_ALIASES.has(name.toLowerCase()) || state.party.some((m) => norm(m.name) === norm(name))) continue;
        const member = makeMember(name, 1);
        sizeUp(member, raw);
        state.party.push(member);
        logNpc(state, 'party', name);
    }
    const items = Array.isArray(carry.inventory) ? carry.inventory : [];
    for (const raw of items.slice(0, 100)) {
        if (!raw || typeof raw !== 'object') continue;
        const name = cleanText(raw.name, 40);
        const qty = int(raw.qty, 0, 99, 0);
        if (!name || !qty) continue;
        const same = state.inventory.find((item) => norm(item.name) === norm(name));
        if (same) {
            same.qty = Math.min(99, same.qty + qty);
            continue;
        }
        const status = cleanText(raw.status, 20).toUpperCase();
        const heal = int(raw.heal, 0, 999, 0);
        state.inventory.push({
            name, qty, heal,
            cure: raw.cure === true,
            status: R.PARTY_BUFFS.includes(status) ? status : null,
            consumable: typeof raw.consumable === 'boolean' ? raw.consumable : Boolean(heal || raw.cure === true || status),
        });
    }
    state.usesEngine = true;
    state.carried = true;
}

export function getLv(state) {
    return R.lvForKills(state.kills);
}

function findByName(list, name) {
    const key = norm(name);
    if (!key) return null;
    const exact = list.find((item) => norm(item.name) === key);
    if (exact) return exact;
    for (const test of [
        (n) => n.startsWith(key) || key.startsWith(n),
        (n) => n.includes(key) || key.includes(n),
    ]) {
        const hits = list.filter((item) => norm(item.name) && test(norm(item.name)));
        if (hits.length === 1) return hits[0];
    }
    return null;
}

export function findMember(state, name) {
    if (PC_ALIASES.has(textOf(name).trim().toLowerCase())) return state.party[0];
    return findByName(state.party, name);
}

function findEnemy(combat, name, { activeOnly = false } = {}) {
    if (!combat) return null;
    const list = activeOnly ? combat.enemies.filter((e) => e.state === 'active') : combat.enemies;
    return findByName(list, name);
}

export function activeEnemies(state) {
    return state.combat ? state.combat.enemies.filter((enemy) => enemy.state === 'active') : [];
}

export function canSpare(combat, enemy) {
    return combat.cls !== 'CLIMAX BATTLE' && enemy.state === 'active' && enemy.mercy >= 100;
}

/** Preview a certain SPARE for the prompt only. The reply's tag still commits the action. */
export function previewSpare(state, message) {
    if (!message || state.combat?.phase !== 'player' || state.gameOver) return null;
    const match = String(message).trim().match(/^(?:\[(.+?)\]\s*)?(?:I\s+)?SPARE\b\s*(?:→|->|:)?\s*(.*)$/i);
    if (!match) return null;
    const actor = currentActor(state);
    if (!actor || (match[1] && norm(match[1]) !== norm(actor.name))) return null;
    const enemies = activeEnemies(state);
    const key = norm(match[2]);
    // Never guess a partial name or select between multiple unnamed targets.
    const target = key ? enemies.find((enemy) => norm(enemy.name) === key)
        : !match[2] && enemies.length === 1 ? enemies[0] : null;
    if (!target || !canSpare(state.combat, target)) return null;
    return { target, remaining: enemies.filter((enemy) => enemy !== target) };
}

/** A Team ACT sent from the HUD ("[A + B] TEAM ACT → ..."), if every member named can still act. */
function previewTeam(state, text) {
    const match = String(text ?? '').match(/^\s*\[([^\]]+)\]\s*TEAM ACT\b/i);
    if (!match) return null;
    const members = [...new Set(match[1].split('+').map((name) => findMember(state, name.trim())))];
    const waiting = waitingMembers(state);
    if (members.length < 2 || members.some((m) => !m || !waiting.includes(m))) return null;
    const actor = currentActor(state);
    return members.includes(actor) ? members : [actor, ...members];
}

/** Keep the prompt, defense history and preset blocks in sync with the turns this action spends. */
export function previewTurn(state, message) {
    if (state.combat?.phase !== 'player' || state.gameOver) return { attacksDue: state.combat?.phase === 'enemy' };
    const spare = previewSpare(state, message);
    const waiting = waitingMembers(state).length;
    if (spare) return { spare, attacksDue: spare.remaining.length > 0 && waiting === 1 };
    const team = previewTeam(state, message);
    // A free-form Team ACT might use every turn. Keep the attack format available if ambiguous.
    const attacksDue = team ? team.length === waiting : waiting <= 1 || /\bteam\b/i.test(String(message ?? ''));
    return { team, attacksDue };
}

export function currentActor(state) {
    const combat = state.combat;
    if (!combat || combat.phase !== 'player') return null;
    return state.party.find((m) => !m.downed && !combat.acted.includes(m.name)) ?? null;
}

/** Party members who still have a turn this round, in order. */
export function waitingMembers(state) {
    const combat = state.combat;
    if (!combat || combat.phase !== 'player') return [];
    return state.party.filter((m) => !m.downed && !combat.acted.includes(m.name));
}

function hasStatus(entity, status) {
    return (entity?.statuses?.[status] ?? 0) > 0;
}

/**
 * What a CONFUSED enemy's attack does this round, decided ahead so the AI can be told before it
 * writes the attacks: {kind: 'normal'|'miss'|'self'|'ally', target?}. null when not confused.
 */
export function wildAttack(state, enemy) {
    const combat = state?.combat;
    if (!combat || !enemy || enemy.state !== 'active' || !hasStatus(enemy, 'CONFUSED') || hasStatus(enemy, 'FEAR')) return null;
    const rng = makeRng(hashString(`${combat.seed ?? ''}|${combat.round}|${enemy.name}|confused`));
    const roll = rng();
    if (roll < R.CONFUSED_ODDS.miss) return { kind: 'miss' };
    if (roll < R.CONFUSED_ODDS.miss + R.CONFUSED_ODDS.self) return { kind: 'self', target: enemy.name };
    if (roll < R.CONFUSED_ODDS.miss + R.CONFUSED_ODDS.self + R.CONFUSED_ODDS.ally) {
        const others = activeEnemies(state).filter((other) => other !== enemy).map((other) => other.name).sort();
        return others.length ? { kind: 'ally', target: others[Math.floor(rng() * others.length)] } : { kind: 'miss' };
    }
    return { kind: 'normal' };
}

/** True when this enemy attacks the party this round (active, not afraid, not confused into a wild swing). */
export function canAttack(state, enemy) {
    if (!enemy || enemy.state !== 'active' || hasStatus(enemy, 'FEAR')) return false;
    return (wildAttack(state, enemy)?.kind ?? 'normal') === 'normal';
}

/** Gives a status that lasts through the next full round. */
function giveStatus(state, entity, status, turns) {
    entity.statuses[status] = turns;
    if (state.combat) state.combat.fresh = [...new Set([...(state.combat.fresh ?? []), `${entity.name}|${status}`])];
}

function useUp(entity, status) {
    if (entity?.statuses) delete entity.statuses[status];
}

// ---------- events ----------

function say(events, kind, text, detail = '') {
    events.push(detail ? { kind, text, detail } : { kind, text });
}

/** "×1.25" with at most two decimals. */
function times(value) {
    return `×${Math.round(value * 100) / 100}`;
}

/** Running totals for the after-battle recap. Only shown to you, never sent to the AI. */
function newStats() {
    return { dealt: 0, taken: 0, healed: 0, items: 0, downs: 0 };
}
function tally(state, key, amount = 1) {
    const combat = state.combat;
    if (!combat || !amount) return;
    combat.stats ??= newStats();
    combat.stats[key] += amount;
}

function addKills(state, count, events) {
    const before = getLv(state);
    state.kills = Math.max(0, state.kills + count);
    const after = getLv(state);
    if (after === before) return;
    const change = R.HP_PER_LV * (after - before);
    for (const member of state.party) {
        member.maxHp = Math.max(1, member.maxHp + change);
        member.lvBonus = Math.max(0, (member.lvBonus ?? 0) + change);
        member.hp = member.downed ? 0 : clamp(member.hp + change, 1, member.maxHp);
    }
    say(events, 'bad', `LV ${after > before ? 'increased' : 'set'} to ${after}. Max HP ${change > 0 ? '+' : ''}${change}.`);
}

// ---------- combat flow ----------

function enemyMaxHp(state, cls, entry, rng) {
    const [min, max] = R.ENEMY_HP[cls];
    const scale = 1 + R.ENEMY_GROWTH_PER_LV[cls].hp * (getLv(state) - 1);
    const size = R.ENEMY_SIZE[String(entry?.size ?? '').toLowerCase()] ?? 1;
    const lo = Math.round(min * scale * size);
    const hi = Math.round(max * scale * size);
    const wanted = toInt(entry?.hp);
    if (wanted !== null) return clamp(wanted, Math.max(1, Math.round(lo * 0.5)), Math.round(hi * 1.5));
    return rollInt(rng, lo, hi);
}

function startOrJoinEncounter(state, data, rng, events) {
    if (state.gameOver) {
        say(events, 'warn', 'Ignored a new encounter after game over.');
        return;
    }
    let cls = R.normalizeClass(data.class ?? data.cls);
    if (cls === 'BATTLE OF HOPES AND DREAMS' && (getLv(state) > 1 || (state.hopesUsed && !state.combat))) {
        say(events, 'warn', 'BATTLE OF HOPES AND DREAMS needs LV 1 and happens once per campaign. Counted as a BOSS battle.');
        cls = 'BOSS';
    }
    const list = Array.isArray(data.enemies) ? data.enemies : (data.enemy ? [data.enemy] : []);
    const entries = list.map((entry) => (typeof entry === 'string' ? { name: entry } : entry))
        .filter((entry) => cleanText(entry?.name));

    if (!state.combat) {
        if (!entries.length) {
            say(events, 'warn', 'Encounter had no enemies, so it was ignored.');
            return;
        }
        if (cls === 'BATTLE OF HOPES AND DREAMS') state.hopesUsed = true;
        // seed: ties CONFUSED rolls to this fight without using the tag's dice (enemy HP stays as it was).
        const seed = hashString(`${cls}|${entries.map((entry) => cleanText(entry.name, 40)).join('|')}`);
        state.combat = { cls, round: 1, phase: 'player', enemies: [], acted: [], attacks: [], actHistory: {}, defenses: [], options: null, env: null, fresh: [], stats: newStats(), seed };
        // "random": false: the AI ran the player's or the story's fight instead of a rolled encounter.
        if (data.random === false || /^(false|no)$/i.test(String(data.random ?? ''))) state.combat.notRandom = true;
        state.aftermath = null;
        say(events, 'info', `${cls} begins!`);
    } else if (data.class || data.cls) {
        state.combat.cls = cls;
    }

    for (const entry of entries.slice(0, 8)) {
        const name = cleanText(entry.name, 40);
        if (findEnemy(state.combat, name) && norm(findEnemy(state.combat, name).name) === norm(name)) continue;
        const maxHp = enemyMaxHp(state, state.combat.cls, entry, rng);
        state.combat.enemies.push({ name, hp: maxHp, maxHp, mercy: 0, statuses: {}, state: 'active' });
        if (state.combat.random) logNpc(state, 'foes', name);
        say(events, 'info', `${name} appears (HP ${maxHp}).`);
    }
    if (data.env && typeof data.env === 'object' && !Array.isArray(data.env)) setEnv(state, data.env);
}

function setOptions(state, data) {
    if (!state.combat) return;
    const act = {};
    const source = data.act ?? data.acts ?? {};
    const pairs = Array.isArray(source)
        ? source.map((row) => [row?.target ?? row?.enemy, row?.acts ?? row?.options])
        : Object.entries(source);
    for (const [target, acts] of pairs) {
        const enemy = findEnemy(state.combat, target, { activeOnly: true });
        if (!enemy || !Array.isArray(acts)) continue;
        act[enemy.name] = acts.map((a) => cleanText(a, 60)).filter(Boolean).slice(0, 6);
    }
    const team = (Array.isArray(data.team) ? data.team : []).map((row) => ({
        members: (Array.isArray(row?.members) ? row.members : []).map((n) => findMember(state, n)?.name).filter(Boolean),
        target: findEnemy(state.combat, row?.target, { activeOnly: true })?.name ?? null,
        act: cleanText(row?.act, 60),
    })).filter((row) => row.members.length >= 2 && row.act).slice(0, 4);
    const env = (Array.isArray(data.env) ? data.env : []).map((e) => cleanText(e, 60)).filter(Boolean).slice(0, 4);
    state.combat.options = { act, team, env };
}

/** The arena: usable props, bystanders and conditions. Each list replaces the old one when given. */
function setEnv(state, data) {
    if (!state.combat) return;
    const list = (value) => (Array.isArray(value) ? value : value ? [value] : [])
        .map((entry) => cleanText(entry, 80)).filter((entry) => entry && !/^none$/i.test(entry)).slice(0, 6);
    const old = state.combat.env ?? { objects: [], bystanders: [], factors: [] };
    const pick = (...keys) => {
        const key = keys.find((k) => k in data);
        return key === undefined ? null : list(data[key]);
    };
    state.combat.env = {
        objects: pick('objects', 'props', 'items') ?? old.objects,
        bystanders: pick('bystanders', 'npcs') ?? old.bystanders,
        factors: pick('factors', 'conditions', 'hazards') ?? old.factors,
    };
}

/** Who is acting: the named member if valid, else whoever is up next. */
function resolveActor(state, data, events) {
    const name = data.actor ?? data.by ?? data.member;
    let member = name ? findMember(state, name) : null;
    if (name && !member) say(events, 'warn', `Unknown party member "${cleanText(name)}"; used whoever was up next.`);
    member ??= currentActor(state) ?? state.party.find((m) => !m.downed) ?? null;
    if (member?.downed) {
        say(events, 'warn', `${member.name} is DOWNED and can't act.`);
        return null;
    }
    return member;
}

function canTakeTurn(state, label, events) {
    if (!state.combat) {
        say(events, 'warn', `${label} outside combat was ignored.`);
        return false;
    }
    if (state.combat.phase !== 'player') {
        say(events, 'warn', `${label} came during the enemies' turn and was ignored.`);
        return false;
    }
    return true;
}

function useTurn(state, member, events) {
    const combat = state.combat;
    if (!combat || !member) return;
    if (combat.acted.includes(member.name)) {
        say(events, 'warn', `${member.name} already acted this round.`);
        return;
    }
    combat.acted.push(member.name);
}

function pickTarget(state, name, events, label) {
    const enemy = findEnemy(state.combat, name, { activeOnly: true });
    if (enemy) return enemy;
    const active = activeEnemies(state);
    if (!name && active.length === 1) return active[0];
    say(events, 'warn', `${label}: no active enemy named "${cleanText(name) || '?'}".`);
    return null;
}

function doFight(state, data, rng, events) {
    if (!canTakeTurn(state, 'FIGHT', events)) return;
    const actor = resolveActor(state, data, events);
    if (!actor) return;
    const target = pickTarget(state, data.target, events, 'FIGHT');
    if (target) {
        const verdict = R.normalizeVerdict(data.verdict, R.FIGHT_VERDICTS, 'hit');
        const roll = rollInt(rng, 1, 6);
        const power = R.fightPower(getLv(state), actor.pc);
        let damage = (roll + power) * R.FIGHT_VERDICTS[verdict];
        const why = [`1d6 rolled ${roll} + attack ${power} (LV ${getLv(state)}${actor.pc ? '' : ', companion'})`, `${verdict} ${times(R.FIGHT_VERDICTS[verdict])}`];
        const mod = (on, label, factor) => { if (on) { damage *= factor; why.push(`${label} ${times(factor)}`); } };
        if (damage > 0 && hasStatus(actor, 'INSPIRED')) { mod(true, 'INSPIRED', 1.5); useUp(actor, 'INSPIRED'); }
        mod(hasStatus(actor, 'RATTLED'), 'RATTLED', 0.75);
        mod(hasStatus(actor, 'EXHAUSTED'), 'EXHAUSTED', 0.75);
        mod(hasStatus(target, 'OFF-BALANCE'), `${target.name} OFF-BALANCE`, 1.25);
        mod(hasStatus(target, 'BOUND'), `${target.name} BOUND`, 1.15);
        mod(hasStatus(target, 'GUARDED'), `${target.name} GUARDED`, 0.5);
        damage = damage > 0 ? Math.max(1, Math.round(damage)) : 0;
        const detail = `${why.join(' · ')} → ${damage}`;

        if (!damage) {
            say(events, 'info', `${actor.name} missed ${target.name}.`, detail);
        } else {
            tally(state, 'dealt', damage);
            target.hp = Math.max(0, target.hp - damage);
            say(events, 'info', `${actor.name} dealt ${damage} damage to ${target.name}${verdict === 'critical' ? ' (critical)' : ''}. HP ${target.hp}/${target.maxHp}.`, detail);
            if (target.hp === 0) {
                if (data.lethal === true || String(data.lethal).toLowerCase() === 'true') {
                    target.state = 'killed';
                    say(events, 'bad', `${target.name} was killed.`);
                    addKills(state, 1, events);
                } else {
                    target.state = 'defeated';
                    say(events, 'good', `${target.name} was defeated.`);
                }
            }
        }
    }
    useTurn(state, actor, events);
}

function mercyCap(cls, verdict, isTeam) {
    const cap = R.MERCY_CAPS[cls]?.[verdict];
    if (cap === null || cap === undefined) return null;
    return isTeam ? Math.min(100, cap * R.TEAM_CAP_MULTIPLIER) : cap;
}

/** Status multiplier for an ACT's MERCY gain, with and without INSPIRED. */
function mercyStatusBonus(actor, target, team) {
    let other = 1;
    if (hasStatus(actor, 'RATTLED')) other *= 0.75;
    if (hasStatus(target, 'FLUSTERED') || hasStatus(target, 'CHARMED')) other *= 1.5;
    if (hasStatus(target, 'TIRED')) other *= 1.25;
    if (hasStatus(target, 'GUARDED')) other *= 0.5;
    const limit = (value) => Math.min(value, R.MAX_MERCY_STATUS_BONUS);
    const inspired = team.some((m) => hasStatus(m, 'INSPIRED'));
    return { without: limit(other), with: limit(other * (inspired ? 1.5 : 1)), inspired };
}

/** " (FLUSTERED, INSPIRED; at most ×2)" — which statuses made up an ACT's MERCY multiplier. */
function mercyStatusNames(actor, target, team, inspired) {
    const names = [
        hasStatus(actor, 'RATTLED') && 'RATTLED ×0.75',
        (hasStatus(target, 'FLUSTERED') || hasStatus(target, 'CHARMED')) && `${hasStatus(target, 'FLUSTERED') ? 'FLUSTERED' : 'CHARMED'} ×1.5`,
        hasStatus(target, 'TIRED') && 'TIRED ×1.25',
        hasStatus(target, 'GUARDED') && 'GUARDED ×0.5',
        inspired && 'INSPIRED ×1.5',
    ].filter(Boolean);
    return names.length ? ` (${names.join(', ')}; at most ×${R.MAX_MERCY_STATUS_BONUS})` : '';
}

function doAct(state, data, rng, events) {
    if (!canTakeTurn(state, 'ACT', events)) return;
    const actor = resolveActor(state, data, events);
    if (!actor) return;
    const combat = state.combat;

    let team = [actor];
    if (Array.isArray(data.team) && data.team.length >= 2) {
        const members = data.team.map((n) => findMember(state, n));
        const unique = [...new Set(members)];
        const problem = members.some((m) => !m) ? 'an unknown member'
            : unique.some((m) => m.downed) ? 'a DOWNED member'
                : unique.some((m) => combat.acted.includes(m.name)) ? 'someone who already acted'
                    : unique.some((m) => hasStatus(m, 'EXHAUSTED')) ? 'an EXHAUSTED member' : null;
        if (problem || unique.length < 2) {
            say(events, 'warn', `Team ACT needs every member ready (it included ${problem ?? 'only one member'}); counted as ${actor.name}'s solo ACT.`);
        } else {
            team = unique.includes(actor) ? unique : [actor, ...unique];
        }
    }

    const actName = cleanText(data.act ?? data.action, 60) || 'ACT';
    const target = pickTarget(state, data.target, events, `ACT ${actName}`);
    if (target) {
        let verdict = norm(actName) === 'check' ? 'check' : R.normalizeVerdict(data.verdict, R.ACT_VERDICTS, null);
        if (!verdict) {
            say(events, 'warn', `ACT "${actName}" had no verdict; counted as minor.`);
            verdict = 'minor';
        }
        const isTeam = team.length > 1;
        const [lo, hi] = R.ACT_VERDICTS[verdict];
        let gain = rollInt(rng, lo, hi);
        const why = [`${verdict} rolls ${lo}–${hi}%: ${gain}`];
        const key = `${norm(target.name)}|${norm(actName)}`;
        const repeats = verdict === 'check' ? 0 : (combat.actHistory[key] ?? 0);
        if (verdict !== 'check') combat.actHistory[key] = repeats + 1;

        let capped = false;
        if (gain > 0) {
            // Order: roll → class cap → repeat penalty → statuses, so good setups always count.
            const cap = mercyCap(combat.cls, verdict, isTeam);
            if (cap !== null && gain > cap) {
                gain = cap;
                capped = true;
                why.push(`${combat.cls}${isTeam ? ' Team' : ''} cap ${cap}%`);
            }
            if (repeats) why.push(`repeated ${repeats}× ${times(0.5 ** repeats)}`);
            gain *= 0.5 ** repeats;
            if (hasStatus(target, 'ENRAGED') && verdict === 'minor') { gain = 0; why.push('ENRAGED ignores minor ACTs'); }
            const bonus = mercyStatusBonus(actor, target, team);
            const plain = Math.round(gain * bonus.without);
            const boosted = Math.round(gain * bonus.with);
            if (bonus.inspired && boosted > plain) team.forEach((m) => useUp(m, 'INSPIRED'));
            const used = boosted > plain ? bonus.with : bonus.without;
            if (gain && used !== 1) why.push(`statuses ${times(used)}${mercyStatusNames(actor, target, team, boosted > plain)}`);
            gain = boosted;
        }

        const who = isTeam ? team.map((m) => m.name).join(' + ') : actor.name;
        if (combat.cls === 'CLIMAX BATTLE' && verdict !== 'check' && verdict !== 'hostile') {
            say(events, 'info', `${who}: ${actName}. MERCY is disabled in a CLIMAX BATTLE.`);
        } else if (verdict === 'check') {
            say(events, 'info', `${who} checked ${target.name}.`);
        } else {
            const before = target.mercy;
            target.mercy = clamp(before + gain, 0, 100);
            const sign = gain >= 0 ? '+' : '';
            const note = [capped ? `${combat.cls} cap` : '', repeats ? 'repeated ACT, weaker' : ''].filter(Boolean).join('; ');
            say(events, gain < 0 ? 'bad' : 'info', `${who}: ${actName} → ${target.name} MERCY ${sign}${gain}%${note ? ` (${note})` : ''} (${before}% → ${target.mercy}%).`, `${why.join(' · ')} → ${sign}${gain}%`);
            if (target.mercy >= 100 && before < 100) say(events, 'good', `${target.name} can be SPARED.`);
        }
    }
    team.forEach((member) => useTurn(state, member, events));
}

function findItem(state, name) {
    return findByName(state.inventory.filter((item) => item.qty > 0), name);
}

function doItem(state, data, events) {
    const inCombat = Boolean(state.combat);
    if (inCombat && !['player', 'defense'].includes(state.combat.phase)) {
        say(events, 'warn', 'ITEM came during the enemies\' turn and was ignored.');
        return;
    }
    const actor = inCombat ? resolveActor(state, data, events) : state.party[0];
    if (!actor) return;
    const item = findItem(state, data.item ?? data.name);
    if (!item) {
        say(events, 'warn', `There is no "${cleanText(data.item ?? data.name) || '?'}" in the inventory.`);
    } else {
        const target = data.target ? findMember(state, data.target) : actor;
        if (!target) {
            say(events, 'warn', `ITEM: unknown target "${cleanText(data.target)}".`);
        } else {
            const parts = [];
            if (item.heal > 0) {
                const before = target.hp;
                target.hp = Math.min(target.maxHp, target.hp + item.heal);
                if (target.downed && target.hp > 0) {
                    target.downed = false;
                    parts.push(`${target.name} is back up`);
                }
                tally(state, 'healed', target.hp - before);
                parts.push(`${target.name} recovered ${target.hp - before} HP (${target.hp}/${target.maxHp})`);
            }
            if (item.cure) {
                R.PARTY_DEBUFFS.forEach((status) => useUp(target, status));
                parts.push('statuses cured');
            }
            if (item.status && R.PARTY_BUFFS.includes(item.status)) {
                giveStatus(state, target, item.status, 1);
                parts.push(`${target.name} is ${item.status}`);
            }
            if (item.consumable) item.qty -= 1;
            tally(state, 'items');
            say(events, 'good', `${actor.name} used ${item.name}${parts.length ? `: ${parts.join(', ')}` : ''}.`);
            state.inventory = state.inventory.filter((entry) => entry.qty > 0);
        }
    }
    if (inCombat && state.combat.phase === 'player') useTurn(state, actor, events);
}

function doSpare(state, data, events) {
    if (!canTakeTurn(state, 'SPARE', events)) return;
    const actor = resolveActor(state, data, events);
    if (!actor) return;
    const target = pickTarget(state, data.target, events, 'SPARE');
    if (target) {
        if (state.combat.cls === 'CLIMAX BATTLE') {
            say(events, 'warn', `SPARE failed: MERCY is locked in a CLIMAX BATTLE.`);
        } else if (canSpare(state.combat, target)) {
            target.state = 'spared';
            say(events, 'good', `${actor.name} spared ${target.name}.`);
        } else {
            say(events, 'info', `SPARE failed: ${target.name}'s MERCY is ${target.mercy}%.`);
        }
    }
    useTurn(state, actor, events);
}

function doSkip(state, data, events) {
    if (!canTakeTurn(state, 'SKIP', events)) return;
    const actor = resolveActor(state, data, events);
    if (!actor) return;
    say(events, 'info', `${actor.name} waited.`);
    useTurn(state, actor, events);
}

function doAttack(state, data, rng, events) {
    const combat = state.combat;
    if (!combat) {
        say(events, 'warn', 'An enemy attack outside combat was ignored.');
        return;
    }
    const named = data.attacker ?? data.enemy ?? data.from;
    // Check the full roster before fuzzy matching or redirecting to another active foe.
    const key = norm(named);
    if (key && combat.enemies.some((enemy) => enemy.state === 'spared' && norm(enemy.name) === key)) {
        say(events, 'info', `Ignored attack from spared enemy "${cleanText(named)}".`);
        return;
    }
    let attacker = findEnemy(combat, named, { activeOnly: true });
    let redirected = false;
    if (!attacker || !canAttack(state, attacker)) {
        // A defeated, misspelled, made-up, afraid or wildly confused attacker: count it as the next
        // enemy that can attack and hasn't yet (damage depends on the battle class, not on who
        // attacks). Ignoring it would leave the fight waiting for an attack that never comes.
        const attacked = new Set(combat.attacks.map((attack) => attack.attacker));
        const stand = activeEnemies(state).find((enemy) => !attacked.has(enemy.name) && canAttack(state, enemy)) ?? null;
        const why = !attacker ? 'isn\'t fighting'
            : hasStatus(attacker, 'FEAR') ? 'is too afraid to attack'
                : 'is CONFUSED and its attack goes wild';
        const who = attacker?.name ?? cleanText(named);
        if (!stand) {
            if (!attacker) say(events, 'warn', `Attack from unknown or inactive enemy "${who || '?'}" was ignored.`);
            else say(events, 'info', `${who} ${why}.`);
            return;
        }
        if (who) say(events, attacker ? 'info' : 'warn', `${attacker ? who : `"${who}"`} ${why}; the attack was counted as ${stand.name}'s.`);
        attacker = stand;
        redirected = true;
    } else {
        // This enemy's own attack replaces one that was only counted for it.
        const stood = combat.attacks.findIndex((attack) => attack.attacker === attacker.name && attack.redirected);
        if (stood !== -1) combat.attacks.splice(stood, 1);
    }
    if (combat.phase === 'player' && waitingMembers(state).length) {
        say(events, 'warn', `Enemies attacked before ${waitingMembers(state).map((m) => m.name).join(', ')} acted.`);
    }

    const rawTarget = data.target ?? data.targets ?? 'PC';
    const names = Array.isArray(rawTarget) ? rawTarget : [rawTarget];
    const all = names.some((n) => String(n).trim().toUpperCase() === 'ALL');
    let targets = all ? state.party.filter((m) => !m.downed) : names.map((n) => findMember(state, n)).filter(Boolean);
    targets = [...new Set(targets)].filter((m) => !m.downed);
    if (!targets.length) targets = state.party.filter((m) => !m.downed).slice(0, 1);
    if (!targets.length) return;

    const base = R.ATTACK_POWER[combat.cls];
    let power = base * (all && targets.length > 1 ? 0.75 : 1);
    const growth = 1 + R.ENEMY_GROWTH_PER_LV[combat.cls].attack * (getLv(state) - 1);
    power *= growth;
    const why = [`${combat.cls} hits for ${Math.round(base * 100)}% of base max HP`];
    if (all && targets.length > 1) why.push(`everyone at once ${times(0.75)}`);
    if (growth !== 1) why.push(`LV ${getLv(state)} ${times(growth)}`);
    const mod = (status, factor) => { if (hasStatus(attacker, status)) { power *= factor; why.push(`${status} ${times(factor)}`); } };
    mod('TIRED', 0.75);
    mod('ENRAGED', 1.25);
    mod('GUARDED', 0.5);
    mod('DISTRACTED', 0.85);

    const name = cleanText(data.name ?? data.attack, 50) || 'Attack';
    const hits = targets.map((member) => {
        // Based on max HP before LV bonuses, so the HP that LV adds is real protection.
        const baseHp = Math.max(1, member.maxHp - (member.lvBonus ?? 0));
        const roll = 0.8 + rng() * 0.4;
        const damage = Math.max(1, Math.round(baseHp * power * roll));
        return { name: member.name, damage, why: `${member.name}: base max HP ${baseHp} · roll ${times(roll)} → up to ${damage}` };
    });
    combat.attacks.push({ attacker: attacker.name, name, hits: hits.map(({ why: _why, ...hit }) => hit), ...(redirected ? { redirected: true } : {}) });
    combat.phase = 'defense';
    say(events, 'bad', `${attacker.name}: ${name} → ${hits.map((h) => `${h.name} (up to ${h.damage})`).join(', ')}.`,
        `${why.join(' · ')}. ${hits.map((h) => h.why).join('; ')}. Your defense decides how much lands.`);
}

function doDefend(state, data, rng, events) {
    const combat = state.combat;
    if (!combat || combat.phase !== 'defense' || !combat.attacks.length) {
        say(events, 'warn', 'A defense result came with no incoming attack and was ignored.');
        return;
    }
    const results = Array.isArray(data.results) ? data.results : [data];
    const lookup = (attack, member) => {
        const forMember = results.filter((r) => r?.target && findMember(state, r.target) === member);
        return forMember.find((r) => r.attacker && findEnemy(combat, r.attacker)?.name === attack.attacker)
            ?? forMember.find((r) => !r.attacker)
            ?? forMember[0]
            ?? results.find((r) => r && !r.target && r.verdict);
    };

    for (const attack of combat.attacks) {
        for (const hit of attack.hits) {
            const member = findMember(state, hit.name);
            if (!member || member.downed) continue;
            const result = lookup(attack, member);
            let verdict = R.normalizeVerdict(result?.verdict, R.DEFENSE_VERDICTS, null);
            if (!verdict) {
                say(events, 'warn', `No defense verdict for ${member.name} against ${attack.name}; counted as a full hit.`);
                verdict = 'full';
            }
            let damage = hit.damage * R.DEFENSE_VERDICTS[verdict];
            const why = [`up to ${hit.damage}`, `${verdict} ${times(R.DEFENSE_VERDICTS[verdict])}`];
            if (damage > 0 && hasStatus(member, 'BRACED')) {
                damage *= 0.5;
                why.push(`BRACED ${times(0.5)}`);
                useUp(member, 'BRACED');
            }
            damage = damage > 0 ? Math.max(1, Math.round(damage)) : 0;
            tally(state, 'taken', damage);
            member.hp = Math.max(0, member.hp - damage);
            const label = { full: 'full hit', glancing: 'glancing', clean: 'clean avoid', counter: 'creative counter' }[verdict];
            say(events, damage ? 'bad' : 'good', `${attack.name} vs ${member.name}: ${label}${damage ? `, took ${damage}. HP ${member.hp}/${member.maxHp}` : ', no damage'}.`, `${why.join(' · ')} → ${damage}`);
            if (verdict === 'counter') {
                giveStatus(state, member, 'INSPIRED', 1);
                say(events, 'good', `${member.name} is INSPIRED for the next turn.`);
            }
            if (member.hp === 0) {
                member.downed = true;
                tally(state, 'downs');
                say(events, 'bad', `${member.name} is DOWNED.`);
            }
        }
    }
    logDefenses(state, results);
    combat.attacks = [];
    if (!state.party.some((m) => !m.downed)) return;
    startNextRound(state, rng, events);
}

/** Remembers what each member did to defend ("move"), so later rounds can spot repeated habits. */
function logDefenses(state, results) {
    const combat = state.combat;
    combat.defenses ??= [];
    for (const result of results) {
        const member = result?.target ? findMember(state, result.target) : null;
        const move = cleanText(result?.move ?? result?.defense ?? result?.action, 80);
        if (!member || !move) continue;
        if (combat.defenses.some((entry) => entry.round === combat.round && entry.name === member.name)) continue;
        combat.defenses.push({
            round: combat.round,
            name: member.name,
            move,
            verdict: R.normalizeVerdict(result.verdict, R.DEFENSE_VERDICTS, null),
        });
    }
    combat.defenses = combat.defenses.slice(-R.DEFENSE_LOG_SIZE);
}

/** A CONFUSED enemy's wild swing: a miss, or a hit on itself or another enemy (never below 1 HP). */
function applyWildAttacks(state, events) {
    const combat = state.combat;
    if (!combat || combat.wildRound === combat.round) return;
    combat.wildRound = combat.round;
    for (const enemy of activeEnemies(state)) {
        const wild = wildAttack(state, enemy);
        if (!wild || wild.kind === 'normal') continue;
        if (wild.kind === 'miss') {
            say(events, 'good', `${enemy.name} is CONFUSED and attacks wildly, hitting nobody.`);
            continue;
        }
        const target = findEnemy(combat, wild.target, { activeOnly: true });
        if (!target) {
            say(events, 'good', `${enemy.name} is CONFUSED and attacks wildly, hitting nobody.`);
            continue;
        }
        const rng = makeRng(hashString(`${combat.seed ?? ''}|${combat.round}|${enemy.name}|wild-damage`));
        const damage = Math.max(1, Math.round(target.maxHp * (R.CONFUSED_DAMAGE[0] + rng() * (R.CONFUSED_DAMAGE[1] - R.CONFUSED_DAMAGE[0]))));
        const dealt = Math.min(damage, Math.max(0, target.hp - 1));
        target.hp -= dealt;
        tally(state, 'dealt', dealt);
        const whom = target === enemy ? 'itself' : target.name;
        say(events, 'good', dealt
            ? `${enemy.name} is CONFUSED and hits ${whom} for ${dealt}. ${target.name} HP ${target.hp}/${target.maxHp}.`
            : `${enemy.name} is CONFUSED and hits ${whom}, but ${target === enemy ? 'it' : target.name} hangs on at 1 HP.`,
            `A wild hit takes ${Math.round(R.CONFUSED_DAMAGE[0] * 100)}–${Math.round(R.CONFUSED_DAMAGE[1] * 100)}% of ${target.name}'s max HP (${target.maxHp}): ${damage}${dealt < damage ? `, stopped at 1 HP → ${dealt}` : ''}`);
    }
}

function tickStatuses(entity, rng, events, isEnemy, fresh, state = null) {
    for (const status of R.TICK_STATUSES) {
        if (!hasStatus(entity, status)) continue;
        if (isEnemy ? entity.state !== 'active' : entity.downed) continue;
        const damage = rollInt(rng, ...R.TICK_DAMAGE);
        if (state) tally(state, isEnemy ? 'dealt' : 'taken', damage);
        entity.hp = Math.max(isEnemy ? 1 : 0, entity.hp - damage);
        say(events, 'bad', `${entity.name} took ${damage} from ${status}. HP ${entity.hp}/${entity.maxHp}.`, `${status} deals ${R.TICK_DAMAGE[0]}–${R.TICK_DAMAGE[1]} at the start of each round${isEnemy ? ' (never below 1 HP for enemies)' : ''}`);
        if (!isEnemy && entity.hp === 0) {
            entity.downed = true;
            if (state) tally(state, 'downs');
            say(events, 'bad', `${entity.name} is DOWNED.`);
        }
    }
    for (const status of Object.keys(entity.statuses)) {
        if (fresh.has(`${entity.name}|${status}`)) continue;
        entity.statuses[status] -= 1;
        if (entity.statuses[status] <= 0) delete entity.statuses[status];
    }
}

function startNextRound(state, rng, events) {
    const combat = state.combat;
    combat.round += 1;
    combat.acted = [];
    combat.attacks = [];
    combat.phase = 'player';
    const fresh = new Set(combat.fresh ?? []);
    combat.fresh = [];
    for (const member of state.party) tickStatuses(member, rng, events, false, fresh, state);
    for (const enemy of combat.enemies) tickStatuses(enemy, rng, events, true, fresh, state);
}

/** What a fight came to, for the recap under the last reply and in the HUD. */
function buildRecap(combat, outcome) {
    const names = (wanted) => combat.enemies.filter((e) => e.state === wanted).map((e) => e.name);
    return {
        outcome,
        cls: combat.cls,
        theme: combat.theme ?? null,
        rounds: combat.round,
        ...newStats(),
        ...(combat.stats ?? {}),
        spared: names('spared'),
        defeated: names('defeated'),
        killed: names('killed'),
    };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "3 rounds · 42 damage dealt · …" (exported for the HUD). */
export function recapLine(recap) {
    const parts = [plural(recap.rounds, 'round'), `${recap.dealt} damage dealt`, `${recap.taken} taken`];
    if (recap.healed) parts.push(`${recap.healed} HP healed`);
    if (recap.items) parts.push(plural(recap.items, 'item') + ' used');
    if (recap.downs) parts.push(`downed ${recap.downs}×`);
    if (recap.spared.length) parts.push(`spared ${recap.spared.join(', ')}`);
    if (recap.defeated.length) parts.push(`defeated ${recap.defeated.join(', ')}`);
    if (recap.killed.length) parts.push(`killed ${recap.killed.join(', ')}`);
    return parts.join(' · ');
}

function endCombat(state, outcome, rng, events) {
    const combat = state.combat;
    if (!combat) return;
    const aftermath = { outcome, cls: combat.cls, gold: 0, drop: false };
    if (outcome === 'victory') {
        aftermath.gold = (rollInt(rng, 1, 10) + rollInt(rng, 1, 10) + 5) * R.REWARD_MULTIPLIER[combat.cls];
        aftermath.drop = rollInt(rng, 1, 100) <= R.ITEM_DROP_CHANCE[combat.cls];
        state.gold += aftermath.gold;
        say(events, 'good', `YOU WON! Got ${R.money(aftermath.gold, state.currency)}.${aftermath.drop ? ' Something dropped!' : ''}`);
    } else if (outcome === 'reset') {
        say(events, 'info', 'Battle reset.');
    } else if (outcome === 'defeat') {
        say(events, 'bad', 'The party was overwhelmed. DEFEAT.');
    } else {
        say(events, 'info', outcome === 'escape' ? 'You escaped.' : 'The fight ended in a truce.');
    }
    if (outcome !== 'reset') {
        aftermath.recap = buildRecap(combat, outcome);
        events.push({ kind: 'recap', text: `Recap: ${recapLine(aftermath.recap)}.`, playerOnly: true });
    }
    for (const member of state.party) {
        member.statuses = {};
        if (member.downed && outcome !== 'reset') {
            member.downed = false;
            member.hp = 1;
            say(events, 'info', `${member.name} gets back up (1 HP).`);
        }
    }
    state.combat = null;
    state.aftermath = outcome === 'reset' ? null : aftermath;
}

function doEnd(state, data, rng, events) {
    if (!state.combat) return;
    const outcome = String(data.outcome ?? data.result ?? '').toLowerCase();
    if (/victory|win/.test(outcome)) {
        if (activeEnemies(state).length && state.combat.cls !== 'BATTLE OF HOPES AND DREAMS') {
            say(events, 'warn', 'VICTORY was claimed while enemies are still fighting; ignored.');
            return;
        }
        endCombat(state, 'victory', rng, events);
    } else if (/truce|peace|negotiat/.test(outcome)) {
        endCombat(state, 'truce', rng, events);
    } else {
        endCombat(state, 'escape', rng, events);
    }
}

// ---------- world tags ----------

function doStatus(state, data, events) {
    const status = cleanText(data.status ?? data.name, 20).toUpperCase().replace(/\s+/g, '-');
    if (!status) return;
    const turns = clamp(toInt(data.turns) ?? 1, 1, R.MAX_STATUS_TURNS);
    const target = findMember(state, data.target) ?? findEnemy(state.combat, data.target, { activeOnly: true });
    if (!target) {
        say(events, 'warn', `STATUS: unknown target "${cleanText(data.target) || '?'}".`);
        return;
    }
    if (data.remove === true || turns <= 0) {
        useUp(target, status);
        say(events, 'info', `${target.name} is no longer ${status}.`);
        return;
    }
    if (status === 'FEAR' && state.combat && state.combat.cls !== 'NORMAL BATTLE' && target.mercy !== undefined) {
        say(events, 'warn', 'FEAR does not work on MINI-BOSS or stronger enemies.');
        return;
    }
    giveStatus(state, target, status, turns);
    say(events, 'info', `${target.name} is ${status} (${turns} turn${turns > 1 ? 's' : ''}).`);
}

/** Most HP a healing item from the story may restore: half the PC's max HP. */
export function itemHealCap(state) {
    return Math.max(R.MIN_ITEM_HEAL_CAP, Math.round(state.party[0].maxHp * R.ITEM_HEAL_CAP));
}

function doGive(state, data, events, { uncapped = false } = {}) {
    const name = cleanText(data.item ?? data.name, 40);
    if (!name) return;
    const qty = clamp(toInt(data.qty ?? data.quantity) ?? 1, 1, 99);
    let item = state.inventory.find((entry) => norm(entry.name) === norm(name));
    if (!item) {
        let heal = clamp(toInt(data.heal) ?? 0, 0, 999);
        const cap = itemHealCap(state);
        if (!uncapped && heal > cap) {
            say(events, 'warn', `${name} would heal ${heal}; items heal at most ${cap} (half the PC's max HP).`);
            heal = cap;
        }
        const status = cleanText(data.status, 20).toUpperCase();
        item = {
            name, qty: 0, heal,
            cure: data.cure === true,
            status: R.PARTY_BUFFS.includes(status) ? status : null,
            consumable: data.consumable === undefined ? Boolean(heal || data.cure || status) : data.consumable !== false,
        };
        state.inventory.push(item);
    }
    item.qty += qty;
    say(events, 'good', `Got ${item.name}${qty > 1 ? ` ×${qty}` : ''}.`);
}

function doTake(state, data, events) {
    const item = findItem(state, data.item ?? data.name);
    if (!item) {
        say(events, 'warn', `Could not remove "${cleanText(data.item ?? data.name) || '?'}": not in the inventory.`);
        return;
    }
    const qty = clamp(toInt(data.qty ?? data.quantity) ?? 1, 1, 99);
    const removed = Math.min(qty, item.qty);
    item.qty -= removed;
    state.inventory = state.inventory.filter((entry) => entry.qty > 0);
    say(events, 'info', `Lost ${item.name}${removed > 1 ? ` ×${removed}` : ''}.`);
}

function doGold(state, data, events) {
    const amount = toInt(data.amount ?? data.value);
    if (!amount) return;
    if (amount < 0 && -amount > state.gold) {
        say(events, 'warn', `Can't spend ${R.money(-amount, state.currency)}: only ${state.gold} on hand.`);
        return;
    }
    state.gold += amount;
    say(events, amount > 0 ? 'good' : 'info', `${amount > 0 ? 'Got' : 'Spent'} ${R.money(Math.abs(amount), state.currency)} (now ${state.gold}).`);
}

function doHp(state, data, events) {
    const member = findMember(state, data.target ?? 'PC');
    const amount = toInt(data.amount ?? data.value);
    if (!member || !amount) {
        if (!member) say(events, 'warn', `HP: unknown party member "${cleanText(data.target)}".`);
        return;
    }
    const before = member.hp;
    member.hp = clamp(member.hp + amount, 0, member.maxHp);
    tally(state, amount > 0 ? 'healed' : 'taken', Math.abs(member.hp - before));
    if (member.downed && member.hp > 0) member.downed = false;
    say(events, amount > 0 ? 'good' : 'bad', `${member.name} ${amount > 0 ? 'recovered' : 'took'} ${Math.abs(member.hp - before)} ${amount > 0 ? 'HP' : 'damage'}. HP ${member.hp}/${member.maxHp}.`);
    if (member.hp === 0) {
        if (!member.downed) tally(state, 'downs');
        member.downed = true;
        say(events, 'bad', `${member.name} is DOWNED.`);
    }
}

function doKill(state, data, events) {
    const enemy = findEnemy(state.combat, data.name ?? data.target, { activeOnly: true });
    if (enemy) {
        enemy.hp = 0;
        enemy.state = 'killed';
    }
    say(events, 'bad', `${cleanText(data.name ?? data.target) || 'Someone'} was killed.`);
    addKills(state, 1, events);
}

function doJoin(state, data, events) {
    const name = cleanText(data.name, 40);
    // Already in the party under any case or spelling of the name (or it's the PC by another word).
    if (!name || PC_ALIASES.has(name.toLowerCase()) || state.party.some((member) => norm(member.name) === norm(name))) return;
    if (state.party.length > R.MAX_COMPANIONS) {
        say(events, 'warn', `The party is full (${R.MAX_COMPANIONS} companions); ${name} could not join.`);
        return;
    }
    const pcMax = state.party[0].maxHp;
    const maxHp = clamp(toInt(data.maxHp ?? data.hp) ?? Math.round(pcMax * 0.9), 8, Math.round(pcMax * 1.5));
    state.party.push(makeMember(name, maxHp));
    logNpc(state, 'party', name);
    say(events, 'good', `${name} joined the party (HP ${maxHp}).`);
}

function doLeave(state, data, events) {
    const member = findMember(state, data.name);
    if (!member || member.pc) return;
    state.party = state.party.filter((m) => m !== member);
    if (state.combat) state.combat.acted = state.combat.acted.filter((n) => n !== member.name);
    say(events, 'info', `${member.name} left the party.`);
}

function doSetup(state, data, events) {
    const currency = cleanText(data.currency, 20);
    if (currency) state.currency = currency;
    const maxHp = toInt(data.maxHp);
    if (maxHp && !state.combat) {
        const pc = state.party[0];
        const lvBonus = R.HP_PER_LV * (getLv(state) - 1);
        pc.maxHp = clamp(maxHp, 10, 99) + lvBonus;
        pc.hp = pc.maxHp;
    }
    if (currency || maxHp) say(events, 'info', `Setup: ${[currency && `currency ${currency}`, maxHp && `max HP ${state.party[0].maxHp}`].filter(Boolean).join(', ')}.`);
}

// ---------- manual fixes (from /vohad) ----------

function applyFix(state, fix, rng, events) {
    const before = events.length;
    switch (fix?.op) {
        case 'hp': case 'maxhp': {
            const value = toInt(fix.value);
            const target = findMember(state, fix.target ?? 'PC') ?? findEnemy(state.combat, fix.target);
            if (!target || value === null) break;
            if (fix.op === 'maxhp') target.maxHp = clamp(value, 1, 9999);
            target.hp = clamp(fix.op === 'hp' ? value : target.hp, 0, target.maxHp);
            if (target.downed !== undefined) target.downed = target.hp === 0;
            say(events, 'fix', `${target.name} HP set to ${target.hp}/${target.maxHp}.`);
            break;
        }
        case 'mercy': {
            const enemy = findEnemy(state.combat, fix.target);
            const value = toInt(fix.value);
            if (!enemy || value === null) break;
            enemy.mercy = clamp(value, 0, 100);
            say(events, 'fix', `${enemy.name} MERCY set to ${enemy.mercy}%.`);
            break;
        }
        case 'gold': {
            const value = toInt(fix.value);
            if (value === null) break;
            state.gold = Math.max(0, value);
            say(events, 'fix', `${state.currency || 'Money'} set to ${state.gold}.`);
            break;
        }
        case 'kills': {
            const value = toInt(fix.value);
            if (value === null || value < 0) break;
            addKills(state, value - state.kills, events);
            say(events, 'fix', `Kills set to ${state.kills} (LV ${getLv(state)}).`);
            break;
        }
        case 'give': doGive(state, fix, events, { uncapped: true }); break;
        case 'take': doTake(state, fix, events); break;
        case 'join': doJoin(state, fix, events); break;
        case 'leave': doLeave(state, fix, events); break;
        case 'end': endCombat(state, 'reset', rng, events); break;
        case 'revive':
            state.gameOver = false;
            for (const member of state.party) {
                member.downed = false;
                member.hp = Math.max(member.hp, 1);
            }
            say(events, 'fix', 'Game over cleared; the party is back on its feet.');
            break;
        default: break;
    }
    for (let i = before; i < events.length; i++) {
        if (events[i].kind !== 'fix') events[i] = { kind: 'fix', text: events[i].text };
    }
}

// ---------- one message ----------

const HANDLERS = {
    ENCOUNTER: (s, d, rng, ev) => startOrJoinEncounter(s, d, rng, ev),
    OPTIONS: (s, d) => setOptions(s, d),
    ENV: (s, d) => setEnv(s, d),
    FIGHT: (s, d, rng, ev) => doFight(s, d, rng, ev),
    ACT: (s, d, rng, ev) => doAct(s, d, rng, ev),
    ITEM: (s, d, rng, ev) => doItem(s, d, ev),
    SPARE: (s, d, rng, ev) => doSpare(s, d, ev),
    SKIP: (s, d, rng, ev) => doSkip(s, d, ev),
    ATTACK: (s, d, rng, ev) => doAttack(s, d, rng, ev),
    DEFEND: (s, d, rng, ev) => doDefend(s, d, rng, ev),
    END: (s, d, rng, ev) => doEnd(s, d, rng, ev),
    STATUS: (s, d, rng, ev) => doStatus(s, d, ev),
    GIVE: (s, d, rng, ev) => doGive(s, d, ev),
    TAKE: (s, d, rng, ev) => doTake(s, d, ev),
    GOLD: (s, d, rng, ev) => doGold(s, d, ev),
    HP: (s, d, rng, ev) => doHp(s, d, ev),
    KILL: (s, d, rng, ev) => doKill(s, d, ev),
    JOIN: (s, d, rng, ev) => doJoin(s, d, ev),
    LEAVE: (s, d, rng, ev) => doLeave(s, d, ev),
    SETUP: (s, d, rng, ev) => doSetup(s, d, ev),
    GAME_OVER: (s) => { s.gameOver = true; s.combat = null; },
};

/** Things that hold no matter which tags came in. */
function settle(state, rng, events) {
    const combat = state.combat;
    if (combat && !activeEnemies(state).length) endCombat(state, 'victory', rng, events);
    if (state.combat && !state.party.some((m) => !m.downed)) {
        if (state.noGameOver) {
            endCombat(state, 'defeat', rng, events);
        } else {
            say(events, 'bad', 'The whole party is DOWNED. GAME OVER.');
            state.gameOver = true;
            state.combat = null;
        }
    }
    const pc = state.party[0];
    if (!state.combat && pc.hp === 0 && !state.gameOver) {
        if (state.noGameOver) {
            pc.hp = 1;
            pc.downed = false;
            say(events, 'bad', `${pc.name} collapses, but gets back up (1 HP).`);
        } else {
            say(events, 'bad', `${pc.name} fell. GAME OVER.`);
            state.gameOver = true;
        }
    }
    if (state.combat && state.combat.phase === 'player' && !waitingMembers(state).length) {
        state.combat.phase = 'enemy';
    }
    // The enemies' turn has come (or its attacks are in): CONFUSED enemies swing wildly.
    if (state.combat && (state.combat.phase === 'enemy' || state.combat.phase === 'defense')) applyWildAttacks(state, events);
    // Afraid or wildly confused enemies don't attack. If none can, the enemy turn has nothing in
    // it: next round (otherwise the fight would wait for attacks that are always refused).
    if (state.combat?.phase === 'enemy' && !activeEnemies(state).some((enemy) => canAttack(state, enemy))) {
        const allAfraid = activeEnemies(state).every((enemy) => hasStatus(enemy, 'FEAR'));
        say(events, 'info', allAfraid ? 'Every enemy is too afraid to attack. Next round.' : 'No enemy can attack this round. Next round.');
        startNextRound(state, rng, events);
    }
}

/**
 * Applies one chat message to the state (mutates it) and returns what happened.
 * @param {object} state
 * @param {{mes?: string, is_user?: boolean, is_system?: boolean, extra?: object}} message
 * @param {number} index
 */
export function applyMessage(state, message, index, tags = null) {
    const events = [];
    if (!message) return events;
    const isAi = !message.is_user && !isSystemMessage(message);

    if (isAi) {
        const found = tags ?? parseTags(message.mes);
        if (found.length) state.usesEngine = true;
        const owedDrop = state.aftermath?.drop === true;
        state.aftermath = null;
        if (owedDrop && !found.some((tag) => tag.name === 'GIVE' && tag.data)) {
            say(events, 'warn', 'The item that dropped in the last battle was never given. Add one with /vohad give <item> [heal <n>].');
        }
        found.forEach((tag, n) => {
            if (!tag.data) {
                say(events, 'warn', `VOHD_${tag.name} had unreadable JSON and was ignored.`);
                return;
            }
            const rng = makeRng(hashString(`${index}|${n}|${tag.raw}`));
            if (state.gameOver && tag.name !== 'GAME_OVER') return;
            HANDLERS[tag.name]?.(state, tag.data, rng, events);
        });
        const rng = makeRng(hashString(`${index}|settle|${message.mes ?? ''}`));
        settle(state, rng, events);
    }

    const fixes = message.extra?.vohad_fixes;
    if (Array.isArray(fixes)) {
        fixes.forEach((fix, n) => applyFix(state, fix, makeRng(hashString(`${index}|fix|${n}`)), events));
        settle(state, makeRng(hashString(`${index}|fixsettle`)), events);
    }
    if (state.aftermath && state.aftermath.at == null) state.aftermath.at = index;
    if (isAi) state.lastEvents = events;
    return events;
}

// ---------- random encounters ----------

/** A roll saved on a message, checked (a hand-edited chat file can hold anything); null if unusable. */
function storedRoll(saved) {
    if (!saved || typeof saved !== 'object' || Array.isArray(saved) || typeof saved.hit !== 'boolean') return null;
    const roll = toInt(saved.roll);
    if (!saved.hit) return { hit: false, roll: roll === null ? null : clamp(roll, 1, 100) };
    return {
        hit: saved.hit,
        roll: roll === null ? null : clamp(roll, 1, 100),
        foes: cleanText(saved.foes, 120) || '1 enemy',
        gender: ['male', 'female'].includes(saved.gender) ? saved.gender : null,
        theme: cleanText(saved.theme, 200) || null,
        ...(typeof saved.anywhere === 'boolean' ? { anywhere: saved.anywhere } : {}),
        ...(typeof saved.interrupt === 'boolean' ? { interrupt: saved.interrupt } : {}),
        // Saved by 1.13.1+, which also records on each answered message whether the AI was told.
        ...(saved.tracked === true ? { tracked: true } : {}),
    };
}

/** Your message outside a fight: roll, unless one is already waiting or the party is resting. */
function encounterOnUser(state, message, index, rules) {
    const enc = state.encounter;
    if (enc.pending || enc.calm < rules.cooldown) return;
    // A roll saved on the message when the AI was told about it wins, so changing the theme
    // list or the settings later can't change a fight already under way.
    const stored = storedRoll(message.extra?.vohad_encounter);
    // Otherwise tied to the message (not the reply), so swipes don't reroll; resending does.
    const result = stored && typeof stored === 'object'
        ? stored
        : rollEncounter(rules, makeRng(hashString(`encounter|${index}|${message.send_date ?? message.mes ?? ''}`)));
    // What was rolled for this message, hit or miss, so it can be saved on it (see combatEngine.js).
    enc.lastRoll = { at: index, stored: Boolean(stored), result: { ...result, anywhere: stored?.anywhere ?? rules.anywhere, interrupt: stored?.interrupt ?? rules.interrupt } };
    if (!result.hit) return;
    const { roll, foes, gender, theme } = result;
    enc.pending = {
        at: index, roll, foes, gender: gender ?? null, theme: theme ?? null, tracked: stored?.tracked === true,
        anywhere: stored?.anywhere ?? rules.anywhere, interrupt: stored?.interrupt ?? rules.interrupt, waited: 0,
    };
}

/**
 * Was the AI told about the rolled encounter when it wrote the reply that started this fight?
 * The interceptor marks the message it answered (`vohad_enc_told` = the roll's message index).
 * Rolls saved before 1.13.1 have no marks: those keep the old rule (any fight takes the theme).
 */
function encounterWasTold(pending, answered) {
    if (!pending.tracked) return true;
    return answered?.extra?.vohad_enc_told === pending.at;
}

/** After any message: a fight that starts takes the rolled encounter's theme; rests count up. */
function encounterAfter(state, message, wasFighting, answered = null) {
    const enc = state.encounter;
    if (!wasFighting && state.combat) {
        // Random encounters are NORMAL (or MINI-BOSS when the story calls for it). A BOSS-class fight
        // starting now is the story's own fight: it doesn't take the encounter's theme. Nor does a
        // fight the AI wasn't told to start, or one it marked "random": false (the player's own).
        const isRolled = enc.pending && R.RANDOM_ENCOUNTER_CLASSES.includes(state.combat.cls)
            && !state.combat.notRandom && encounterWasTold(enc.pending, answered);
        delete state.combat.notRandom;
        if (isRolled) {
            if (enc.pending.theme) state.combat.theme = enc.pending.theme;
            if (enc.pending.gender) state.combat.foeGender = enc.pending.gender;
            state.combat.random = true;
            for (const enemy of state.combat.enemies) logNpc(state, 'foes', enemy.name);
        }
        enc.pending = null;
        return;
    }
    if (wasFighting && !state.combat) {
        enc.calm = 0;
        return;
    }
    if (state.combat || message.is_user || isSystemMessage(message)) return;
    enc.calm++;
    if (enc.pending && ++enc.pending.waited >= HOLD_REPLIES) enc.pending = null;
}

/**
 * Rebuilds the state from the whole chat.
 * `battle` maps each message that belongs to a fight to 'reply' (the AI reply that starts,
 * continues or ends it) or 'command' (a player message sent during it), for the battle look.
 * @param {object[]} chat
 * @param {{pcName?: string, baseMaxHp?: number, currency?: string, upTo?: number, tagCache?: WeakMap, cache?: object, encounters?: object|null}} options
 *   `encounters`: rules from resolveEncounterRules(), or null for no random encounters
 */
export function replayChat(chat, options = {}) {
    const last = Math.min(options.upTo ?? Infinity, (chat?.length ?? 0) - 1);
    const { pcName, baseMaxHp, currency, noGameOver, encounters, carry } = options;
    return replayMessages(chat, last, {
        cache: options.cache,
        settings: { pcName, baseMaxHp, currency, noGameOver, encounters, carry },
        metadata(message) {
            const extra = message?.extra;
            if (!message?.is_user && !extra?.vohad_fixes && extra?.vohad_enc_told == null) return;
            return JSON.stringify([message?.send_date, extra?.vohad_fixes, extra?.vohad_encounter, extra?.vohad_enc_told]);
        },
        create() {
            const state = createState(options);
            if (carry) applyCarry(state, carry);
            return { state, events: new Map(), battle: new Map() };
        },
        // Old event lists are immutable. Only the state and the two maps change as we play.
        copy: ({ state, events, battle }) => ({ state: structuredClone(state), events: new Map(events), battle: new Map(battle) }),
        apply({ state, events, battle }, message, index) {
            let tags = null;
            if (options.tagCache && message && !message.is_user) {
                const cached = options.tagCache.get(message);
                if (cached && cached.mes === message.mes) tags = cached.tags;
                else {
                    tags = parseTags(message.mes);
                    options.tagCache.set(message, { mes: message.mes, tags });
                }
            }
            const fighting = Boolean(state.combat);
            if (options.encounters && message?.is_user && !fighting && !state.gameOver) encounterOnUser(state, message, index, options.encounters);
            const happened = applyMessage(state, message, index, tags);
            if (message) encounterAfter(state, message, fighting, index > 0 ? chat[index - 1] : null);
            if (happened.length) events.set(index, happened);
            if (message && !isSystemMessage(message)) {
                if (message.is_user) {
                    if (fighting) battle.set(index, 'command');
                } else if (fighting || state.combat) {
                    battle.set(index, 'reply');
                }
            }
        },
    });
}
