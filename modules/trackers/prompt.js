// Text sent to the tracker AI, and the short world block the story AI reads.

import { shortName } from './core.js';
import { nameKey, NO_SPACES } from '../engine/text.js';

const cut = (text, max) => {
    const value = String(text ?? '');
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

export const TRACKER_INSTRUCTIONS = `You keep the world trackers for "Voyage of Hopes and Dreams", a text RPG inspired by UNDERTALE and DELTARUNE. Read the latest story and update the trackers. Reply with ONE JSON object and nothing else: no markdown, no explanation, start with { and end with }. Leave out fields you have nothing for.

{
  "scene": {"region": "", "location": "", "date": "Day 1, Monday", "time": "Morning", "weather": "", "npcs": ["names present"], "tasks": ["current objectives"], "ooc": "GM scene intentions and notes", "zone": "Safe"},
  "alife": {"online": ["NPC — location — activity"], "offline": ["NPC — location — activity"], "goals": ["NPC — current goal"], "relations": ["NPCs — relationship change"], "factions": ["faction — activity or conflict"], "developments": ["significant change since the last update"]},
  "npcs": [{"name": "", "nickname": "", "tier": "minor", "colour": "#7E8C54", "physiology": "", "sociology": "", "psychology": "", "irrationality": "", "strengths": "", "weaknesses": "", "traits": "", "alife": "", "nemesis": "", "backstory": ""}],
  "locations": [{"name": "", "nickname": "", "region": "", "layout": "", "atmosphere": "", "alife": "", "nemesis": "", "backstory": ""}],
  "news": [{"name": "", "date": "Day 1", "type": "Fact", "origin": "", "involved": "", "event": "", "effect": "", "backstory": ""}]
}

Rules:
* "scene": always the full current scene. "time" is Morning, Afternoon, Evening or Night. "zone" is Safe in a home or private sanctuary, otherwise Dangerous.
* "alife": the world keeps living off-screen ("online" = in the current scene, "offline" = elsewhere). NPCs pursue goals and needs, relations shift, factions compete. Give the full lists with 1–4 short entries each for active threads only, or null when nothing changed.
* "npcs": only notable named NPCs who are new, or known NPCs whose sheet changed: give "name" plus the new or changed fields only. Use the 3D character model (physiology, sociology, psychology). [] when none.
* "tier" (give it for a new NPC, or when it changes): "major" for recurring or story-important characters (named allies, antagonists, quest givers, anyone the story keeps coming back to); "minor" for people met in passing and random-encounter foes.
* "locations": the same for notable places. [] when none.
* "news": only new facts or rumours that happened or spread in the story ("type" is Fact or Rumour). [] when none.
* Use only what the story shows or clearly implies, keep names exactly as written, and keep every entry short.`;

function knownLine(label, list, describe) {
    if (!list.length) return `${label}: none yet`;
    return `${label}: ${list.map(describe).join('; ')}`;
}

const npcLabel = (npc) => (npc.nickname ? `${npc.name} ("${npc.nickname}")` : npc.name);

/** Every major NPC (up to 80) and the 30 most recent minor ones, so the AI keeps names and tiers straight. */
function knownNpcLines(npcs) {
    const major = npcs.filter((npc) => npc.major);
    const minor = npcs.filter((npc) => !npc.major);
    if (!major.length) return [knownLine('Known NPCs', minor.slice(-60), npcLabel)];
    const lines = [knownLine('Known NPCs (major)', major.slice(-80), npcLabel)];
    if (minor.length) lines.push(knownLine('Known NPCs (minor, recent)', minor.slice(-30), npcLabel));
    return lines;
}

/**
 * Messages for the tracker AI.
 * @param {object} world the trackers before the newest reply
 * @param {{name: string, text: string}[]} recent the latest messages, oldest first
 */
export function buildTrackerRequest(world, recent) {
    const current = [
        `Scene: ${world.scene ? JSON.stringify(world.scene) : 'none yet'}`,
        `A-Life: ${world.alife ? JSON.stringify(world.alife) : 'none yet'}`,
        ...knownNpcLines(world.npcs),
        knownLine('Known locations', world.locations.slice(-40), (place) => place.name),
        knownLine('Recent news', world.news.slice(-8), (item) => `${item.name} (${item.type ?? 'Fact'})`),
    ].join('\n');
    const story = recent.map((entry) => `${entry.name}: ${entry.text}`).join('\n\n');
    return [
        { role: 'system', content: TRACKER_INSTRUCTIONS },
        { role: 'user', content: `CURRENT TRACKERS\n${current}\n\nLATEST STORY (oldest first)\n${story}\n\nReturn the JSON update for the newest message.` },
    ];
}

function npcSummary(npc) {
    const name = `* ${npc.name}${npc.nickname ? ` ("${npc.nickname}")` : ''}`;
    // A minor NPC gets one short note: who they are at a glance.
    if (npc.major === false) return `${name} (minor): ${cut(npc.traits || npc.psychology || npc.physiology || 'no notes yet', 120)}`;
    const parts = [npc.psychology, npc.traits, npc.strengths && `strengths: ${npc.strengths}`, npc.weaknesses && `weaknesses: ${npc.weaknesses}`, npc.nemesis && `nemesis: ${npc.nemesis}`]
        .filter(Boolean).join('; ');
    return `${name}: ${cut(parts || npc.physiology || 'no notes yet', 320)}`;
}

/** Majors first (up to `majors`), then minors (up to `minors`), each group in list order. */
function byTier(list, majors, minors) {
    return [...list.filter((npc) => npc.major !== false).slice(0, majors), ...list.filter((npc) => npc.major === false).slice(0, minors)];
}

const norm = nameKey;

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * Whether `text` names this NPC or place: the full name or nickname (any case), or the first
 * word (3+ letters) of a longer name when written capitalised ("Jimble" for "Jimble Pebblesworth").
 */
export function isMentioned(entry, text) {
    if (!text) return false;
    // Japanese, Chinese and Thai don't put spaces between words: any occurrence counts there.
    const found = (word, flags) => {
        if (NO_SPACES.test(word)) return text.toLowerCase().includes(word.toLowerCase());
        // Most names are absent. Only compile the Unicode word boundaries for candidates.
        const literal = escapeRegex(word);
        if (!new RegExp(literal, flags).test(text)) return false;
        return new RegExp(`(^|[^\\p{L}\\p{N}])${literal}(?=$|[^\\p{L}\\p{N}])`, flags).test(text);
    };
    for (const label of [entry.name, entry.nickname]) {
        const value = String(label ?? '').trim();
        if (value.length >= 2 && found(value, 'iu')) return true;
    }
    const short = shortName(entry.name);
    return Boolean(short) && /^\p{Lu}/u.test(short) && found(short, 'u');
}

const MAX_MENTIONED_NPCS = 4;
const MAX_MENTIONED_PLACES = 2;
const MAX_KNOWN_MAJORS = 50;
const MAX_RECENT_MINORS = 10;

/**
 * The world block the story AI reads before each reply.
 * @param {object} world
 * @param {{mentions?: string, battle?: boolean}} [options]
 *   mentions: the latest story text; known NPCs and places named in it get their full notes,
 *   even before the trackers list them as present.
 *   battle: during a fight the engine block carries the battle, so only the scene, the NPCs
 *   in it and the place are sent (world activity, news and the known lists wait until after).
 */
export function buildWorldPrompt(world, { mentions = '', battle = false } = {}) {
    const lines = [battle
        ? '[VOHAD WORLD (short, during battle): kept by VOHAD Companion. Stay consistent with it; write no sheets.]'
        : '[VOHAD WORLD: kept by VOHAD Companion. Stay consistent with it; write no sheets.]'];
    const scene = world.scene;
    if (scene) {
        const where = [scene.region, scene.location].filter(Boolean).join(' › ');
        const parts = battle ? [where, scene.time, scene.weather] : [where, scene.date, scene.time, scene.weather, scene.zone && `Zone: ${scene.zone}`];
        if (parts.some(Boolean)) lines.push(`Scene: ${parts.filter(Boolean).join(' | ')}`);
        if (scene.npcs?.length) lines.push(`Present: ${scene.npcs.join(', ')}`);
        if (!battle && scene.tasks?.length) lines.push(`Tasks: ${scene.tasks.join('; ')}`);
        if (!battle && scene.ooc) lines.push(`GM notes: ${cut(scene.ooc, 300)}`);
    }
    const alife = world.alife;
    if (alife && !battle) {
        const parts = Object.entries(alife).filter(([, list]) => list?.length).map(([key, list]) => `${key}: ${list.join('; ')}`);
        if (parts.length) lines.push(`A-Life: ${cut(parts.join(' | '), 900)}`);
    }
    const present = new Set((scene?.npcs ?? []).map(norm));
    const here = world.npcs.filter((npc) => [npc.name, npc.nickname, shortName(npc.name)].some((label) => label && present.has(norm(label))));
    if (here.length) lines.push('NPCs present:', ...byTier(here, battle ? 4 : 6, battle ? 2 : 4).map(npcSummary));
    // Newest first, so a recently met NPC wins over an old one with the same first name.
    const named = byTier(world.npcs.filter((npc) => !here.includes(npc) && isMentioned(npc, mentions)).reverse(), battle ? 2 : MAX_MENTIONED_NPCS, battle ? 1 : 2);
    if (named.length) lines.push('NPCs just mentioned (not in the scene yet):', ...named.map(npcSummary));
    const others = world.npcs.filter((npc) => !here.includes(npc) && !named.includes(npc));
    if (others.length && !battle) {
        // Every major NPC stays in view however long ago they appeared; minor ones only while recent.
        const major = others.filter((npc) => npc.major !== false);
        const minor = others.filter((npc) => npc.major === false).slice(-MAX_RECENT_MINORS);
        if (major.length) lines.push(`Other known NPCs: ${cut(major.slice(-MAX_KNOWN_MAJORS).map((npc) => npc.name).join(', '), 600)}`);
        if (minor.length) lines.push(`${major.length ? 'Minor NPCs met recently' : 'Other known NPCs'}: ${cut(minor.map((npc) => npc.name).join(', '), 200)}`);
    }
    const place = world.locations.find((loc) => scene && (norm(loc.name) === norm(scene.location) || (loc.nickname && norm(loc.nickname) === norm(scene.location))));
    if (place) lines.push(`This place: ${cut([place.layout, place.atmosphere, place.alife].filter(Boolean).join('; '), battle ? 250 : 400)}`);
    if (battle) return lines.length > 1 ? lines.join('\n') : '';
    const places = world.locations.filter((loc) => loc !== place && isMentioned(loc, mentions)).reverse().slice(0, MAX_MENTIONED_PLACES);
    for (const loc of places) {
        const where = loc.region ? ` (${loc.region})` : '';
        lines.push(`Mentioned place, ${loc.name}${where}: ${cut([loc.layout, loc.atmosphere, loc.alife].filter(Boolean).join('; ') || 'no notes yet', 300)}`);
    }
    if (world.locations.length) lines.push(`Known locations: ${cut(world.locations.slice(-20).map((loc) => loc.name).join(', '), 300)}`);
    if (world.news.length) {
        lines.push(`Recent news: ${world.news.slice(-3).map((item) => `[${item.type ?? 'Fact'}] ${item.name}: ${cut(item.event ?? '', 160)}`).join(' | ')}`);
    }
    return lines.length > 1 ? lines.join('\n') : '';
}
