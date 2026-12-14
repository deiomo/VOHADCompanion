// Text sent to the tracker AI, and the short world block the story AI reads.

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

const norm = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Titles that start many names: "Lady" alone must not call up "Lady Lunchroom".
const TITLES = new Set(['the', 'a', 'an', 'old', 'big', 'little', 'young', 'lady', 'lord', 'sir', 'dame', 'mr', 'mrs', 'ms', 'miss', 'mister', 'madam', 'dr', 'doctor', 'professor', 'prof', 'king', 'queen', 'prince', 'princess', 'captain', 'general', 'officer', 'guard', 'saint', 'st', 'uncle', 'aunt', 'grandma', 'grandpa',
    // Words that start sentences, so a name beginning with one is never matched on it alone.
    'you', 'and', 'but', 'her', 'his', 'its', 'not', 'now', 'yes', 'why', 'how', 'who', 'all', 'one', 'two', 'our', 'new', 'red', 'mad', 'sad', 'shy']);

/**
 * Whether `text` names this NPC or place: the full name or nickname (any case), or the first
 * word (3+ letters) of a longer name when written capitalised ("Jimble" for "Jimble Pebblesworth").
 */
export function isMentioned(entry, text) {
    if (!text) return false;
    const found = (word, flags) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegex(word)}(?=$|[^\\p{L}\\p{N}])`, flags).test(text);
    for (const label of [entry.name, entry.nickname]) {
        const value = String(label ?? '').trim();
        if (value.length >= 2 && found(value, 'iu')) return true;
    }
    const first = String(entry.name ?? '').trim().split(/\s+/);
    if (first.length > 1 && first[0].length >= 3 && !TITLES.has(first[0].toLowerCase()) && /^\p{Lu}/u.test(first[0])) {
        return found(first[0], 'u');
    }
    return false;
}

const MAX_MENTIONED_NPCS = 4;
const MAX_MENTIONED_PLACES = 2;

/**
 * The world block the story AI reads before each reply.
 * @param {object} world
 * @param {{mentions?: string}} [options] the latest story text: known NPCs and places named in
 *   it get their full notes, even before the trackers list them as present.
 */
export function buildWorldPrompt(world, { mentions = '' } = {}) {
    const lines = ['[VOHAD WORLD: tracked by the VOHAD Companion extension with a separate call. Stay consistent with it. Do not write scene, a-life, npc, location or news sheets; the extension keeps them.]'];
    const scene = world.scene;
    if (scene) {
        const where = [scene.region, scene.location].filter(Boolean).join(' › ');
        lines.push(`Scene: ${[where, scene.date, scene.time, scene.weather, scene.zone && `Zone: ${scene.zone}`].filter(Boolean).join(' | ')}`);
        if (scene.npcs?.length) lines.push(`Present: ${scene.npcs.join(', ')}`);
        if (scene.tasks?.length) lines.push(`Tasks: ${scene.tasks.join('; ')}`);
        if (scene.ooc) lines.push(`GM notes: ${cut(scene.ooc, 300)}`);
    }
    const alife = world.alife;
    if (alife) {
        const parts = Object.entries(alife).filter(([, list]) => list?.length).map(([key, list]) => `${key}: ${list.join('; ')}`);
        if (parts.length) lines.push(`A-Life: ${cut(parts.join(' | '), 900)}`);
    }
    const present = new Set((scene?.npcs ?? []).map(norm));
    const here = world.npcs.filter((npc) => present.has(norm(npc.name)) || (npc.nickname && present.has(norm(npc.nickname))));
    if (here.length) lines.push('NPCs present:', ...here.slice(0, 6).map(npcSummary));
    // Newest first, so a recently met NPC wins over an old one with the same first name.
    const named = world.npcs.filter((npc) => !here.includes(npc) && isMentioned(npc, mentions)).reverse().slice(0, MAX_MENTIONED_NPCS);
    if (named.length) lines.push('NPCs just mentioned (not in the scene yet):', ...named.map(npcSummary));
    const others = world.npcs.filter((npc) => !here.includes(npc) && !named.includes(npc));
    if (others.length) lines.push(`Other known NPCs: ${cut(others.slice(-25).map((npc) => npc.name).join(', '), 400)}`);
    const place = world.locations.find((loc) => scene && (norm(loc.name) === norm(scene.location) || (loc.nickname && norm(loc.nickname) === norm(scene.location))));
    if (place) lines.push(`This place: ${cut([place.layout, place.atmosphere, place.alife].filter(Boolean).join('; '), 400)}`);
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
