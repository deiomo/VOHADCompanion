// VOHAD world trackers: scene, A-Life, NPCs, locations and news.
// Pure module (no SillyTavern imports) so it can be tested in Node.
// Updates come from a separate AI call (saved on the message they describe)
// or from sheets the story AI still writes in its replies.

import { hashString } from '../engine/core.js';
import { isSystemMessage, nameKey } from '../engine/text.js';

export const SCENE_FIELDS = ['region', 'location', 'date', 'time', 'weather', 'npcs', 'tasks', 'ooc', 'zone'];
export const SCENE_LISTS = ['npcs', 'tasks'];
export const ALIFE_FIELDS = ['online', 'offline', 'goals', 'relations', 'factions', 'developments'];
export const NPC_FIELDS = ['name', 'nickname', 'colour', 'physiology', 'sociology', 'psychology', 'irrationality', 'strengths', 'weaknesses', 'traits', 'alife', 'nemesis', 'backstory'];
export const LOCATION_FIELDS = ['name', 'nickname', 'region', 'layout', 'atmosphere', 'alife', 'nemesis', 'backstory'];
export const NEWS_FIELDS = ['name', 'date', 'type', 'origin', 'involved', 'event', 'effect', 'backstory'];

const MAX_ENTRIES = { npcs: 300, locations: 200, news: 150 };
const FIELD_LENGTH = 600;
const LIST_LENGTH = 8;

const norm = nameKey;

function cleanText(value, max = FIELD_LENGTH) {
    if (value === null || value === undefined) return '';
    if (Array.isArray(value)) return cleanText(value.map((item) => cleanText(item, max)).filter(Boolean).join('; '), max);
    if (typeof value === 'object') return cleanText(value.name ?? value.text ?? '', max);
    return String(value).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

const EMPTY = /^(none|n\/a|na|nothing|-|—|null|unknown|blank|empty)$/i;

function cleanList(value, commas = false) {
    const items = Array.isArray(value) ? value
        : value && typeof value === 'object' ? [value]
            : String(value ?? '').split(commas ? /\r?\n|[;,]\s*/ : /\r?\n|;\s*/);
    return items.map((item) => cleanText(cleanText(item, 200).replace(/^\s*[-*•]\s*/, ''), 200))
        .filter((item) => item && !EMPTY.test(item))
        .slice(0, LIST_LENGTH);
}

/** Field names as AIs write them, e.g. "A-Life", "color", "NPCs present". */
function fieldKey(raw) {
    const key = norm(raw);
    const aliases = {
        color: 'colour', alifestatus: 'alife', npcspresent: 'npcs', presentnpcs: 'npcs', npc: 'npcs',
        task: 'tasks', objectives: 'tasks', notes: 'ooc', gmnotes: 'ooc', place: 'location',
        nick: 'nickname', title: 'name', kind: 'type', development: 'developments', faction: 'factions',
        relation: 'relations', goal: 'goals', zonetype: 'zone',
    };
    return aliases[key] ?? key;
}

export function createWorld() {
    return { scene: null, alife: null, npcs: [], locations: [], news: [] };
}

function cleanEntity(raw, fields) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const entity = {};
    for (const [rawKey, value] of Object.entries(raw)) {
        const key = fieldKey(rawKey);
        if (!fields.includes(key)) continue;
        const text = cleanText(value, key === 'name' || key === 'nickname' ? 60 : FIELD_LENGTH);
        if (text && !EMPTY.test(text)) entity[key] = text;
    }
    if (entity.colour && !/^#[0-9a-f]{3,8}$/i.test(entity.colour)) delete entity.colour;
    return entity.name ? entity : null;
}

function cleanScene(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const scene = {};
    for (const [rawKey, value] of Object.entries(raw)) {
        const key = fieldKey(rawKey);
        if (!SCENE_FIELDS.includes(key)) continue;
        if (SCENE_LISTS.includes(key)) {
            scene[key] = cleanList(value, key === 'npcs');
        } else {
            const text = cleanText(value, key === 'ooc' ? FIELD_LENGTH : 120);
            if (text && !EMPTY.test(text)) scene[key] = text;
        }
    }
    if (scene.zone) scene.zone = /safe/i.test(scene.zone) ? 'Safe' : /danger/i.test(scene.zone) ? 'Dangerous' : scene.zone;
    return Object.keys(scene).length ? scene : null;
}

function cleanAlife(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const alife = {};
    for (const [rawKey, value] of Object.entries(raw)) {
        const key = fieldKey(rawKey);
        if (ALIFE_FIELDS.includes(key)) alife[key] = cleanList(value);
    }
    return Object.keys(alife).length ? alife : null;
}

function asArray(value) {
    if (Array.isArray(value)) return value;
    return value && typeof value === 'object' ? [value] : [];
}

/** Turns any AI-shaped update into the one shape the trackers use. */
export function normalizeUpdate(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const pick = (...keys) => raw[Object.keys(raw).find((k) => keys.includes(norm(k)))];
    const update = {
        scene: cleanScene(pick('scene')),
        alife: cleanAlife(pick('alife', 'world', 'alifesheet')),
        npcs: asArray(pick('npcs', 'npc', 'characters')).map((e) => cleanEntity(e, NPC_FIELDS)).filter(Boolean),
        locations: asArray(pick('locations', 'location', 'places')).map((e) => cleanEntity(e, LOCATION_FIELDS)).filter(Boolean),
        news: asArray(pick('news', 'rumours', 'rumors')).map((e) => cleanEntity(e, NEWS_FIELDS)).filter(Boolean),
    };
    const empty = !update.scene && !update.alife && !update.npcs.length && !update.locations.length && !update.news.length;
    return empty ? null : update;
}

// Titles that start many names: "Lady" alone must never stand for "Lady Lunchroom".
export const NAME_TITLES = new Set(['the', 'a', 'an', 'old', 'big', 'little', 'young', 'lady', 'lord', 'sir', 'dame', 'mr', 'mrs', 'ms', 'miss', 'mister', 'madam', 'dr', 'doctor', 'professor', 'prof', 'king', 'queen', 'prince', 'princess', 'captain', 'general', 'officer', 'guard', 'saint', 'st', 'uncle', 'aunt', 'grandma', 'grandpa',
    // Words that start sentences, so a name beginning with one is never matched on it alone.
    'you', 'and', 'but', 'her', 'his', 'its', 'not', 'now', 'yes', 'why', 'how', 'who', 'all', 'one', 'two', 'our', 'new', 'red', 'mad', 'sad', 'shy']);

/** "Jimble" for "Jimble Pebblesworth": the first word of a longer name, when it can stand alone. */
export function shortName(name) {
    const words = String(name ?? '').trim().split(/\s+/);
    if (words.length < 2) return '';
    const first = words[0].replace(/[^\p{L}\p{N}'-]/gu, '');
    return first.length >= 3 && !NAME_TITLES.has(first.toLowerCase()) ? first : '';
}

const isOneWord = (name) => !/\s/.test(String(name ?? '').trim());

function findEntity(list, entity) {
    // The same name first, so a nickname that matches another entry never renames it into a duplicate.
    const name = norm(entity.name);
    const exact = name && list.find((item) => norm(item.name) === name);
    if (exact) return exact;
    const keys = [name, norm(entity.nickname)].filter(Boolean);
    return list.find((item) => keys.includes(norm(item.name)) || (item.nickname && keys.includes(norm(item.nickname))));
}

/**
 * The same NPC under a shorter or longer name: "Jimble" and "Jimble Pebblesworth". Only when
 * exactly one NPC fits, so two Jimbles are never merged.
 */
function findByShortName(list, entity) {
    if (isOneWord(entity.name)) {
        const key = norm(entity.name);
        const matches = list.filter((item) => norm(shortName(item.name)) === key);
        return matches.length === 1 ? { found: matches[0], keepName: true } : null;
    }
    const short = norm(shortName(entity.name));
    if (!short) return null;
    const matches = list.filter((item) => isOneWord(item.name) && norm(item.name) === short);
    const longer = list.filter((item) => norm(shortName(item.name)) === short);
    return matches.length === 1 && !longer.length ? { found: matches[0], keepName: false } : null;
}

function mergeEntities(list, entries, max, at, { shortNames = false } = {}) {
    for (const entry of entries) {
        const found = findEntity(list, entry);
        if (found) {
            Object.assign(found, entry, { updatedAt: at });
            continue;
        }
        const alias = shortNames ? findByShortName(list, entry) : null;
        if (alias) {
            const { found: known, keepName } = alias;
            const oldName = known.name;
            const { name, ...rest } = entry;
            Object.assign(known, rest, { updatedAt: at });
            if (keepName) {
                // "Jimble" arrived for "Jimble Pebblesworth": keep the full name.
                known.nickname ||= name;
            } else {
                // "Jimble Pebblesworth" arrived for "Jimble": take the full name.
                known.name = name;
                known.nickname ||= oldName;
            }
            continue;
        }
        list.push({ ...entry, updatedAt: at });
    }
    if (list.length > max) list.splice(0, list.length - max);
}

/** Applies one update to the world (mutates it). Given fields replace old ones; NPCs, places and news merge by name. */
export function applyUpdate(world, update, at = 0) {
    if (!update) return world;
    if (update.scene) world.scene = { ...(world.scene ?? {}), ...update.scene };
    if (update.alife) world.alife = { ...(world.alife ?? {}), ...update.alife };
    mergeEntities(world.npcs, update.npcs ?? [], MAX_ENTRIES.npcs, at, { shortNames: true });
    mergeEntities(world.locations, update.locations ?? [], MAX_ENTRIES.locations, at);
    mergeEntities(world.news, update.news ?? [], MAX_ENTRIES.news, at);
    return world;
}

// ---------- reading what AIs write ----------

/**
 * Reads one JSON object starting at `start`, repairing what models get wrong: raw line breaks
 * inside strings, // comments, and replies cut off by the token limit (the unfinished part is
 * dropped and the brackets are closed).
 * @returns {{text: string, complete: boolean}[]} candidates to try, best first
 */
function scanJson(source, start) {
    let out = '';
    const stack = [];
    const cuts = [];
    let inString = false;
    let escaped = false;
    const closers = (list) => list.slice().reverse().join('');
    for (let i = start; i < source.length; i++) {
        const c = source[i];
        if (inString) {
            if (escaped) { out += c; escaped = false; continue; }
            if (c === '\\') { out += c; escaped = true; continue; }
            if (c === '"') { inString = false; out += c; continue; }
            if (c === '\n') { out += '\\n'; continue; }
            if (c === '\r') continue;
            if (c === '\t') { out += '\\t'; continue; }
            out += c;
            continue;
        }
        if (c === '"' || c === '“' || c === '”') { inString = true; out += '"'; continue; }
        if (c === '/' && source[i + 1] === '/') {
            while (i < source.length && source[i] !== '\n') i++;
            continue;
        }
        if (c === '{' || c === '[') { stack.push(c === '{' ? '}' : ']'); out += c; continue; }
        if (c === '}' || c === ']') {
            if (stack[stack.length - 1] !== c) return [];
            stack.pop();
            out += c;
            if (!stack.length) return [{ text: out, complete: true }];
            continue;
        }
        if (c === ',') cuts.push({ at: out.length, stack: stack.slice() });
        out += c;
    }
    // Cut off: close everything as it stands, then try again from each earlier comma.
    const candidates = [{ text: out + (inString ? '"' : '') + closers(stack), complete: false }];
    for (let n = cuts.length - 1; n >= 0 && candidates.length < 40; n--) {
        candidates.push({ text: out.slice(0, cuts[n].at) + closers(cuts[n].stack), complete: false });
    }
    return candidates;
}

function tryParse(text) {
    const fixed = text.replace(/[‘’]/g, '\'').replace(/,\s*([}\]])/g, '$1');
    for (const attempt of [text, fixed]) {
        try {
            const value = JSON.parse(attempt);
            if (value && typeof value === 'object' && !Array.isArray(value)) return value;
        } catch { /* try the next form */ }
    }
    return null;
}

/**
 * Pulls the tracker update out of an AI reply (thinking, code fences, chatter, broken or
 * cut-off JSON allowed).
 * @returns {{update: object|null, truncated: boolean, hadJson: boolean}}
 */
export function readTrackerReply(text) {
    const body = String(text ?? '')
        .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
        .replace(/^[\s\S]*<\/think(?:ing)?>/i, '')
        .replace(/```(?:json)?/gi, '');
    let hadJson = false;
    let from = body.indexOf('{');
    for (let tries = 0; from >= 0 && tries < 20; tries++) {
        for (const candidate of scanJson(body, from)) {
            hadJson = true;
            const parsed = tryParse(candidate.text);
            const update = parsed && normalizeUpdate(parsed);
            if (update) return { update, truncated: !candidate.complete, hadJson };
        }
        from = body.indexOf('{', from + 1);
    }
    return { update: null, truncated: false, hadJson };
}

/** The update in an AI reply, or null. */
export function parseTrackerReply(text) {
    return readTrackerReply(text).update;
}

const SHEET_NAMES = { scene: 'scene', alife: 'alife', npc: 'npcs', location: 'locations', news: 'news' };
// A sheet starts with a bold name (**scene**:), so a blank "* location:" field is never read as a new sheet.
const SHEET_HEADER = /^\s*(?:[-•]\s+)?\*\*\s*(scene|a-?life|npc|location|news)\s*:?\s*\*\*\s*:?\s*$/i;
const FIELD_LINE = /^\s*(?:[-*•]\s*)?\*{0,2}([A-Za-z][A-Za-z \-]{0,24}?)\*{0,2}\s*:\s*(.*)$/;

/**
 * Reads the hidden sheets a story AI writes (<!-- **scene**: ... -->), forgiving the usual
 * slips: "-" bullets, missing or reordered lines, values that run onto the next line.
 */
export function parseSheets(text) {
    const raw = { scene: null, alife: null, npcs: [], locations: [], news: [] };
    let found = false;
    for (const comment of String(text ?? '').matchAll(/<!--([\s\S]*?)-->/g)) {
        let section = null;
        let fields = null;
        let last = null;
        const flush = () => {
            if (!section || !fields || !Object.keys(fields).length) return;
            found = true;
            if (section === 'scene' || section === 'alife') raw[section] = { ...(raw[section] ?? {}), ...fields };
            else raw[section].push(fields);
        };
        for (const line of comment[1].split(/\r?\n/)) {
            const header = line.match(SHEET_HEADER);
            if (header) {
                flush();
                section = SHEET_NAMES[norm(header[1])];
                fields = {};
                last = null;
                continue;
            }
            if (!section) continue;
            const field = line.match(FIELD_LINE);
            if (field) {
                last = fieldKey(field[1]);
                fields[last] = field[2];
            } else if (last && line.trim()) {
                fields[last] += `\n${line.trim()}`;
            }
        }
        flush();
    }
    return found ? normalizeUpdate(raw) : null;
}

// ---------- the whole chat ----------

/** The saved tracker update of a message, if it still matches the message's text. */
export function storedUpdate(message) {
    const saved = message?.extra?.vohad_world;
    if (!saved || saved.hash !== hashString(message.mes ?? '')) return null;
    return saved.update ?? null;
}

/** What to save on a message after a tracker call. */
export function makeStored(message, update) {
    return { hash: hashString(message?.mes ?? ''), update, at: Date.now() };
}

/**
 * Rebuilds the world from the chat. Returns the world and how many AI replies came after the
 * last tracker call (so the caller can decide when the next one is due).
 * @param {Array} chat
 * @param {{upTo?: number, readSheets?: boolean, skipStoredAt?: number, sheetCache?: WeakMap}} options
 */
/** The trackers as they stand, to carry into a new chat (see replayWorld's `start`). */
export function snapshotWorld(world) {
    if (!world) return null;
    const strip = (list) => (list ?? []).map(({ updatedAt: _at, ...entry }) => entry);
    return { scene: world.scene ? { ...world.scene } : null, alife: world.alife ? { ...world.alife } : null, npcs: strip(world.npcs), locations: strip(world.locations), news: strip(world.news) };
}

export function replayWorld(chat, { upTo = Infinity, readSheets = true, skipStoredAt = -1, sheetCache = null, start = null } = {}) {
    const world = createWorld();
    // A carried snapshot (chat metadata): cleaned like any update, and older than every message.
    if (start) applyUpdate(world, normalizeUpdate(start), -1);
    let lastTracked = -1;
    let repliesSince = 0;
    const last = Math.min(upTo, (chat?.length ?? 0) - 1);
    for (let index = 0; index <= last; index++) {
        const message = chat[index];
        if (!message || message.is_user || isSystemMessage(message)) continue;
        repliesSince++;
        if (readSheets) {
            let sheets;
            const cached = sheetCache?.get(message);
            if (cached && cached.mes === message.mes) {
                sheets = cached.sheets;
            } else {
                sheets = parseSheets(message.mes);
                sheetCache?.set(message, { mes: message.mes, sheets });
            }
            if (sheets) applyUpdate(world, structuredClone(sheets), index);
        }
        const stored = index === skipStoredAt ? null : storedUpdate(message);
        if (stored) {
            applyUpdate(world, stored, index);
            lastTracked = index;
            repliesSince = 0;
        }
    }
    return { world, lastTracked, repliesSince };
}

/** Message text without hidden sheets, tags or HTML, for the tracker AI to read. */
export function storyText(text, max = 2500) {
    const clean = String(text ?? '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
        .replace(/<[^>]*>/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    return clean.length > max ? `…${clean.slice(clean.length - max)}` : clean;
}
