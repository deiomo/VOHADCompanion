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
  "npcs": [{"name": "", "nickname": "", "colour": "#7E8C54", "physiology": "", "sociology": "", "psychology": "", "irrationality": "", "strengths": "", "weaknesses": "", "traits": "", "alife": "", "nemesis": "", "backstory": ""}],
  "locations": [{"name": "", "nickname": "", "region": "", "layout": "", "atmosphere": "", "alife": "", "nemesis": "", "backstory": ""}],
  "news": [{"name": "", "date": "Day 1", "type": "Fact", "origin": "", "involved": "", "event": "", "effect": "", "backstory": ""}]
}

Rules:
- "scene": always the full current scene. "time" is Morning, Afternoon, Evening or Night. "zone" is Safe in a home or private sanctuary, otherwise Dangerous.
- "alife": the world keeps living off-screen ("online" = in the current scene, "offline" = elsewhere). NPCs pursue goals and needs, relations shift, factions compete. Give the full lists with 1–4 short entries each for active threads only, or null when nothing changed.
- "npcs": only notable named NPCs who are new, or known NPCs whose sheet changed: give "name" plus the new or changed fields only. Use the 3D character model (physiology, sociology, psychology). [] when none.
- "locations": the same for notable places. [] when none.
- "news": only new facts or rumours that happened or spread in the story ("type" is Fact or Rumour). [] when none.
- Use only what the story shows or clearly implies, keep names exactly as written, and keep every entry short.`;

function knownLine(label, list, describe) {
    if (!list.length) return `${label}: none yet`;
    return `${label}: ${list.map(describe).join('; ')}`;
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
        knownLine('Known NPCs', world.npcs.slice(-60), (npc) => (npc.nickname ? `${npc.name} ("${npc.nickname}")` : npc.name)),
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
    const parts = [npc.psychology, npc.traits, npc.strengths && `strengths: ${npc.strengths}`, npc.weaknesses && `weaknesses: ${npc.weaknesses}`, npc.nemesis && `nemesis: ${npc.nemesis}`]
        .filter(Boolean).join('; ');
    return `- ${npc.name}${npc.nickname ? ` ("${npc.nickname}")` : ''}: ${cut(parts || npc.physiology || 'no notes yet', 320)}`;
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
    const found = (word, flags) => (NO_SPACES.test(word)
        ? text.toLowerCase().includes(word.toLowerCase())
        : new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegex(word)}(?=$|[^\\p{L}\\p{N}])`, flags).test(text));
    for (const label of [entry.name, entry.nickname]) {
        const value = String(label ?? '').trim();
        if (value.length >= 2 && found(value, 'iu')) return true;
    }
    const short = shortName(entry.name);
    return Boolean(short) && /^\p{Lu}/u.test(short) && found(short, 'u');
}

const MAX_MENTIONED_NPCS = 4;
const MAX_MENTIONED_PLACES = 2;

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
        ? '[VOHAD WORLD (short, during battle): tracked by the VOHAD Companion extension. Stay consistent with it. Do not write scene, a-life, npc, location or news sheets.]'
        : '[VOHAD WORLD: tracked by the VOHAD Companion extension with a separate call. Stay consistent with it. Do not write scene, a-life, npc, location or news sheets; the extension keeps them.]'];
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
    if (here.length) lines.push('NPCs present:', ...here.slice(0, battle ? 4 : 6).map(npcSummary));
    // Newest first, so a recently met NPC wins over an old one with the same first name.
    const named = world.npcs.filter((npc) => !here.includes(npc) && isMentioned(npc, mentions)).reverse().slice(0, battle ? 2 : MAX_MENTIONED_NPCS);
    if (named.length) lines.push('NPCs just mentioned (not in the scene yet):', ...named.map(npcSummary));
    const others = world.npcs.filter((npc) => !here.includes(npc) && !named.includes(npc));
    if (others.length && !battle) lines.push(`Other known NPCs: ${cut(others.slice(-25).map((npc) => npc.name).join(', '), 400)}`);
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
