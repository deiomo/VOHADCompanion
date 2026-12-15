// Turns the engine state into the short block the AI reads before every reply.

import { activeEnemies, canAttack, currentActor, findMember, getLv, waitingMembers, wildAttack } from './core.js';
import { lvAtmosphere } from './rules.js';
import { encounterLine } from './encounters.js';

function statusText(entity) {
    const entries = Object.entries(entity.statuses ?? {});
    return entries.length ? ` [${entries.map(([name, turns]) => `${name} ${turns}t`).join(', ')}]` : '';
}

function memberLine(member) {
    return `${member.name} HP ${member.hp}/${member.maxHp}${member.downed ? ' DOWNED' : ''}${statusText(member)}`;
}

function enemyLine(enemy, cls) {
    if (enemy.state !== 'active') return `${enemy.name} ${enemy.state.toUpperCase()}`;
    const mercy = cls === 'CLIMAX BATTLE' ? 'MERCY disabled' : `MERCY ${enemy.mercy}%${enemy.mercy >= 100 ? ' (can be SPARED)' : ''}`;
    return `${enemy.name} HP ${enemy.hp}/${enemy.maxHp} | ${mercy}${statusText(enemy)}`;
}

function itemLine(item) {
    const effects = [item.heal ? `heals ${item.heal}` : '', item.cure ? 'cures statuses' : '', item.status ? `gives ${item.status}` : '']
        .filter(Boolean).join(', ');
    return `${item.name} x${item.qty}${effects ? ` (${effects})` : ''}`;
}

function envLine(env) {
    if (!env) return 'Arena: not described yet';
    const part = (label, list) => `${label}: ${list.length ? list.join(', ') : 'none'}`;
    return `Arena: ${part('Objects', env.objects)} | ${part('Bystanders', env.bystanders)} | ${part('Factors', env.factors)}`;
}

const ENV_ASK = 'Also write VOHD_ENV {"objects":[...],"bystanders":[...],"factors":[...]} with the arena as it is now (1–3 short entries each; [] for none).';

/** A Team ACT sent from the HUD ("[A + B] TEAM ACT → ..."), if every member named can still act. */
function teamFromMessage(state, text) {
    const match = String(text ?? '').match(/^\s*\[([^\]]+)\]\s*TEAM ACT\b/i);
    if (!match) return null;
    const members = [...new Set(match[1].split('+').map((name) => findMember(state, name.trim())))];
    const waiting = waitingMembers(state);
    if (members.length < 2 || members.some((m) => !m || !waiting.includes(m))) return null;
    return members;
}

const ATTACK_ASK = 'If any enemy is still active afterward, describe each active enemy\'s incoming attack and write one VOHD_ATTACK per attacking enemy.';

/** " Attacking now: Mossie, Slime." (the enemies still fighting, not afraid and not swinging wildly) */
function attackersNote(state) {
    const names = activeEnemies(state).filter((enemy) => canAttack(state, enemy)).map((enemy) => enemy.name);
    return names.length ? ` Attacking now: ${names.join(', ')} (only these; defeated or spared enemies don't attack).` : '';
}

/** " Mossie is CONFUSED: its attack goes wild and hits Pebblesworth instead..." for each wild swing this round. */
function confusedNote(state) {
    return activeEnemies(state).map((enemy) => {
        const wild = wildAttack(state, enemy);
        if (!wild || wild.kind === 'normal') return '';
        const what = { miss: 'misses everyone', self: 'hits itself', ally: `hits ${wild.target} instead` }[wild.kind];
        return ` ${enemy.name} is CONFUSED: its attack goes wild and ${what} (the engine applies it); narrate that and write no VOHD_ATTACK for ${enemy.name}.`;
    }).join('');
}

/** Each member's last few defenses ("move" in VOHD_DEFEND), for spotting repeated habits. */
function defenseLog(state, names = null) {
    const log = state.combat?.defenses ?? [];
    const members = state.party.filter((member) => !member.downed && (!names || names.includes(member.name)));
    const parts = members.map((member) => {
        const recent = log.filter((entry) => entry.name === member.name).slice(-3);
        if (!recent.length) return '';
        return `${member.name}: ${recent.map((entry) => `${entry.move} (round ${entry.round}${entry.verdict ? `, ${entry.verdict}` : ''})`).join('; ')}`;
    }).filter(Boolean);
    return parts.length ? `Recent defenses: ${parts.join(' | ')}` : '';
}

/** " Pup and Mossie have FEAR and don't attack." (empty when nobody is afraid) */
function afraidNote(state) {
    const afraid = activeEnemies(state).filter((enemy) => enemy.statuses?.FEAR > 0).map((enemy) => enemy.name);
    if (!afraid.length) return '';
    return ` ${afraid.join(' and ')} ${afraid.length > 1 ? 'have' : 'has'} FEAR and ${afraid.length > 1 ? "don't" : "doesn't"} attack.`;
}

function jobText(state, playerMessage, encounter) {
    const combat = state.combat;
    if (state.gameOver) {
        return 'The game is over. Do not start new encounters or award anything.';
    }
    if (!combat) {
        const lines = ['Outside combat. Narrate normally. Report any change to HP, items, currency, kills or the party with VOHD tags. Start a fight with VOHD_ENCOUNTER, then VOHD_ENV for the arena.'];
        const after = state.aftermath;
        if (after) {
            const label = { victory: 'VICTORY', escape: 'ESCAPE', truce: 'TRUCE', defeat: 'DEFEAT (the party was overwhelmed; no game over)' }[after.outcome] ?? after.outcome;
            lines.push(`The last battle just ended: ${label}.${after.gold ? ` The engine already added ${after.gold} ${state.currency}.` : ''} Narrate the aftermath briefly.`);
            if (after.drop) lines.push('An item dropped: invent one fitting item and add it with VOHD_GIVE.');
        }
        if (encounter) {
            const line = encounterLine(state.encounter?.pending, encounter.zone);
            if (line) lines.push(line);
        }
        return lines.join(' ');
    }
    if (combat.phase === 'player') {
        const actor = currentActor(state);
        const waiting = waitingMembers(state);
        const noNumbers = 'Narrate the attempt but never state damage, HP or MERCY numbers, or whether a foe falls: the engine announces results.';
        const nextUp = (after) => {
            if (!after.length) return [`Nobody else acts this round. ${ATTACK_ASK}${afraidNote(state)}${confusedNote(state)}`, ENV_ASK];
            return [`Then stop. ${after[0].name} acts next: end with VOHD_OPTIONS of ACT ideas for ${after[0].name}.`, ...(combat.env ? [] : [ENV_ASK])];
        };
        const team = teamFromMessage(state, playerMessage);
        if (team) {
            const members = team.includes(actor) ? team : [actor, ...team];
            const names = members.map((m) => m.name);
            return [
                `The player chose a Team ACT for ${names.join(' + ')}. Write one VOHD_ACT with "actor":"${actor.name}" and "team":${JSON.stringify(names)}; it uses all of their turns.`,
                noNumbers,
                ...nextUp(waiting.filter((m) => !members.includes(m))),
            ].join(' ');
        }
        const lines = [
            `It is ${actor.name}'s turn. Resolve ONLY ${actor.name}'s action from the player's message and write exactly one action tag with "actor":"${actor.name}" (VOHD_FIGHT, VOHD_ACT, VOHD_ITEM, VOHD_SPARE or VOHD_SKIP).`,
            noNumbers,
        ];
        if (waiting.length === 1) {
            lines.push(`This is the last party turn this round. ${ATTACK_ASK}${afraidNote(state)}${confusedNote(state)}`, ENV_ASK);
        } else {
            lines.push(...nextUp(waiting.slice(1)));
            lines.push(`If the player's message is instead a Team ACT, add "team" to VOHD_ACT: it uses every listed member's turn, the next to act is the first one in the turn order who was not in it, and if nobody is left, write the enemy attacks instead of VOHD_OPTIONS.`);
        }
        return lines.join(' ');
    }
    if (combat.phase === 'enemy') {
        return `Every party member has acted. Describe each active enemy's incoming attack (target and how it moves) and write one VOHD_ATTACK per attacking enemy.${attackersNote(state)}${afraidNote(state)}${confusedNote(state)} Do not resolve the attacks yet. ${ENV_ASK}`;
    }
    const incoming = combat.attacks.map((attack) => `${attack.attacker}'s ${attack.name} → ${attack.hits.map((hit) => hit.name).join(', ')}`).join('; ');
    const first = state.party.find((member) => !member.downed)?.name ?? 'the party';
    const targets = [...new Set(combat.attacks.flatMap((attack) => attack.hits.map((hit) => hit.name)))];
    const habits = defenseLog(state, targets) ? ' Compare each defense with Recent defenses above: a repeated habit is judged harsher (MINI-BOSS and stronger foes read and bait it); a genuinely new idea is judged on its own merit.' : '';
    return `DEFENSE: incoming ${incoming}. Judge how well the player's defense answers each attack and write one VOHD_DEFEND with a verdict (full, glancing, clean or counter) and a short "move" (what they did, in a few words) for every target.${habits} Do not state damage numbers. Then begin the next round: ${first} acts first; end with VOHD_OPTIONS, and with VOHD_ENV if the arena changed.`;
}

/**
 * The engine block sent to the AI before each reply.
 * @param {object} state
 * @param {{playerMessage?: string, encounter?: {zone?: string|null}|null}} [options]
 *   playerMessage: the player's message this reply answers; encounter: pass it (with the
 *   place's Safe/Dangerous zone if known) to tell the AI about a rolled random encounter
 */
export function buildStatePrompt(state, { playerMessage = '', encounter = null } = {}) {
    const lv = getLv(state);
    const [pc, ...companions] = state.party;
    const lines = [
        '[VOHAD ENGINE: authoritative game state. These numbers are final; never contradict, invent or restate them.]',
        `PC: ${memberLine(pc)} | LV ${lv} (${state.kills} kills, atmosphere: ${lvAtmosphere(lv)}) | ${state.gold} ${state.currency}`,
        `Party: ${companions.length ? companions.map(memberLine).join('; ') : 'none'}`,
        `Inventory: ${state.inventory.length ? state.inventory.map(itemLine).join('; ') : 'empty'}`,
    ];
    const combat = state.combat;
    if (combat) {
        const phase = { player: 'PLAYER PHASE', enemy: 'ENEMY TURN', defense: 'DEFENSE PHASE' }[combat.phase];
        lines.push(`Combat: ${combat.cls} | Round ${combat.round} | ${phase}`);
        if (combat.theme) lines.push(`Encounter theme: ${combat.theme} (keep it until the fight ends)`);
        lines.push(`Enemies: ${combat.enemies.map((enemy) => enemyLine(enemy, combat.cls)).join('; ')}`);
        lines.push(envLine(combat.env));
        if (combat.phase === 'player') {
            const done = state.party.filter((m) => combat.acted.includes(m.name)).map((m) => m.name);
            const order = waitingMembers(state).map((m) => m.name);
            lines.push(`Turn order left: ${order.join(' → ')}${done.length ? ` (done: ${done.join(', ')})` : ''}`);
        }
        const attacksDue = combat.phase !== 'player' || waitingMembers(state).length <= 1;
        const habits = attacksDue ? defenseLog(state, combat.phase === 'defense' ? [...new Set(combat.attacks.flatMap((attack) => attack.hits.map((hit) => hit.name)))] : null) : '';
        if (habits) lines.push(habits);
        if (!activeEnemies(state).length) lines.push('No enemies remain.');
    }
    const results = (state.lastEvents ?? []).filter((event) => !event.playerOnly);
    if (results.length) {
        lines.push(`Last results: ${results.map((event) => event.text).join(' ')}`);
    }
    lines.push(`YOUR JOB THIS REPLY: ${jobText(state, playerMessage, encounter)}`);
    return lines.join('\n');
}

/** Turn-by-turn state for SillyTavern's music and effects. */
export function fxStateFromEngine(state) {
    const combat = state.combat;
    return {
        inCombat: Boolean(combat),
        isDefense: combat?.phase === 'defense',
        isResult: !combat && state.aftermath?.outcome === 'victory',
        isGameOver: state.gameOver,
        battleClass: combat?.cls ?? state.aftermath?.cls ?? null,
    };
}
