// Turns the engine state into the short block the AI reads before every reply.

import { activeEnemies, canAttack, currentActor, findMember, getLv, previewSpare, waitingMembers, wildAttack } from './core.js';
import { lvAtmosphere, money } from './rules.js';
import { encounterLines } from './encounters.js';

function statusText(entity) {
    const entries = Object.entries(entity.statuses ?? {});
    return entries.length ? ` [${entries.map(([name, turns]) => `${name} ${turns}t`).join(', ')}]` : '';
}

function memberLine(member) {
    return `${member.name} HP ${member.hp}/${member.maxHp}${member.downed ? ' DOWNED' : ''}${statusText(member)}`;
}

function enemyLine(enemy, cls, spare) {
    if (enemy === spare?.target) return `${enemy.name} SPARED this turn`;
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

// The VOHD_ENV and VOHD_ENCOUNTER formats live in the preset's always-sent Combat Start rule.
const ENV_ASK = 'Write `VOHD_ENV` for the current arena.';

/** A Team ACT sent from the HUD ("[A + B] TEAM ACT → ..."), if every member named can still act. */
function teamFromMessage(state, text) {
    const match = String(text ?? '').match(/^\s*\[([^\]]+)\]\s*TEAM ACT\b/i);
    if (!match) return null;
    const members = [...new Set(match[1].split('+').map((name) => findMember(state, name.trim())))];
    const waiting = waitingMembers(state);
    if (members.length < 2 || members.some((m) => !m || !waiting.includes(m))) return null;
    return members;
}

const ATTACK_ASK = 'For each remaining attacker, describe the incoming attack and write one `VOHD_ATTACK`. Leave attacks unresolved.';

/** "Attacking now: Mossie, Slime." (the enemies still fighting, not afraid and not swinging wildly) */
function attackersNote(state) {
    const names = activeEnemies(state).filter((enemy) => canAttack(state, enemy)).map((enemy) => enemy.name);
    return names.length ? `Attacking now: ${names.join(', ')} (only these; defeated or spared enemies don't attack).` : '';
}

/** "Mossie is CONFUSED: its attack goes wild and hits Pebblesworth instead..." for each wild swing this round. */
function confusedNotes(state) {
    return activeEnemies(state).map((enemy) => {
        const wild = wildAttack(state, enemy);
        if (!wild || wild.kind === 'normal') return '';
        const what = { miss: 'misses everyone', self: 'hits itself', ally: `hits ${wild.target} instead` }[wild.kind];
        return `${enemy.name} is CONFUSED: its attack goes wild and ${what} (the engine applies it). Narrate that and write no \`VOHD_ATTACK\` for ${enemy.name}.`;
    }).filter(Boolean);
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

/** "Pup and Mossie have FEAR and don't attack." (empty when nobody is afraid) */
function afraidNote(state) {
    const afraid = activeEnemies(state).filter((enemy) => enemy.statuses?.FEAR > 0).map((enemy) => enemy.name);
    if (!afraid.length) return '';
    return `${afraid.join(' and ')} ${afraid.length > 1 ? 'have' : 'has'} FEAR and ${afraid.length > 1 ? "don't" : "doesn't"} attack.`;
}

/** The enemy-attack instructions: the ask, then who attacks, who is afraid and whose attack goes wild. */
function attackLines(state, ask = ATTACK_ASK, attackers = false) {
    return [ask, attackers ? attackersNote(state) : '', afraidNote(state), ...confusedNotes(state)].filter(Boolean);
}

const NO_NUMBERS = 'Narrate only the attempt. No stats or fallen foes. Await engine results.';

/** What the AI has to do in this reply, one instruction per line (bulleted by the caller). */
function jobLines(state, playerMessage, encounter, spare) {
    const combat = state.combat;
    if (state.gameOver) {
        return ['GAME OVER. No new encounters or rewards.'];
    }
    if (!combat) {
        const lines = ['Continue the story. Report changes via story tags.'];
        const after = state.aftermath;
        if (after) {
            const label = { victory: 'VICTORY', escape: 'ESCAPE', truce: 'TRUCE', defeat: 'DEFEAT (the party was overwhelmed; no game over)' }[after.outcome] ?? after.outcome;
            lines.push(`${label}.${after.gold ? ` Already awarded ${money(after.gold, state.currency)}.` : ''} Briefly narrate the aftermath.`);
            if (after.drop) lines.push('An item dropped: invent one fitting item and add it with `VOHD_GIVE`.');
        }
        if (encounter) lines.push(...encounterLines(state.encounter?.pending, encounter.zone));
        return lines;
    }
    if (combat.phase === 'player') {
        const actor = currentActor(state);
        const waiting = waitingMembers(state);
        const nextUp = (after) => {
            if (!after.length) return ['Nobody else acts this round.', ...attackLines(state), ENV_ASK];
            return [`Then stop. ${after[0].name} acts next: end with \`VOHD_OPTIONS\` of ACT ideas for ${after[0].name}.`, ...(combat.env ? [] : [ENV_ASK])];
        };
        if (spare) {
            const { target, remaining } = spare;
            const tag = JSON.stringify({ actor: actor.name, target: target.name });
            const lines = [
                `SPARE confirmed. Narrate ${target.name}'s SPARE reaction once now, following the active preset. They leave combat immediately and cannot attack.`,
                `Write \`<!-- VOHD_SPARE ${tag} -->\`.`,
            ];
            if (!remaining.length) return [...lines, 'Battle over. Stop after the SPARE tag. No attacks, defense or next turn.'];
            lines.push(`Still fighting: ${remaining.map((enemy) => enemy.name).join(', ')}.`);
            if (waiting.length > 1) return [...lines, ...nextUp(waiting.slice(1))];
            // CONFUSED targets, FEAR and the attacker list must all use the post-SPARE roster.
            const next = { ...state, combat: { ...combat, enemies: remaining } };
            const ask = remaining.some((enemy) => canAttack(next, enemy)) ? ATTACK_ASK : 'No attacks against the party this round.';
            return [...lines, ...attackLines(next, ask, true), ENV_ASK];
        }
        const team = teamFromMessage(state, playerMessage);
        if (team) {
            const members = team.includes(actor) ? team : [actor, ...team];
            const names = members.map((m) => m.name);
            return [
                `Team ACT for ${names.join(' + ')}. Write one \`VOHD_ACT\` with \`"actor":"${actor.name}"\` and \`"team":${JSON.stringify(names)}\`. This uses all listed turns.`,
                NO_NUMBERS,
                ...nextUp(waiting.filter((m) => !members.includes(m))),
            ];
        }
        const lines = [
            `It is ${actor.name}'s turn. Resolve only the chosen action. Write one action tag with \`"actor":"${actor.name}"\`: \`VOHD_FIGHT\`, \`VOHD_ACT\`, \`VOHD_ITEM\`, \`VOHD_SPARE\` or \`VOHD_SKIP\`.`,
            NO_NUMBERS,
        ];
        if (waiting.length === 1) {
            lines.push('This is the last party turn.', ...attackLines(state), ENV_ASK);
        } else {
            lines.push(...nextUp(waiting.slice(1)));
            lines.push('A Team ACT instead spends all listed turns. Give the next free member options. If none remain, replace `VOHD_OPTIONS` with enemy attacks.');
        }
        return lines;
    }
    if (combat.phase === 'enemy') {
        return ['Every party member has acted.', ...attackLines(state, 'Describe targets and attack paths. Write one `VOHD_ATTACK` per attacker. Leave attacks unresolved.', true), ENV_ASK];
    }
    const incoming = combat.attacks.map((attack) => `${attack.attacker}'s ${attack.name} → ${attack.hits.map((hit) => hit.name).join(', ')}`).join('; ');
    const first = state.party.find((member) => !member.downed)?.name ?? 'the party';
    const targets = [...new Set(combat.attacks.flatMap((attack) => attack.hits.map((hit) => hit.name)))];
    return [
        `DEFENSE: incoming ${incoming}.`,
        'Judge the defense against each attack. Write one `VOHD_DEFEND` with a verdict (full, glancing, clean or counter) and short "move" per target. No damage numbers.',
        ...(defenseLog(state, targets) ? ['Judge a repeated habit from Recent defenses harsher. Judge new ideas on merit.'] : []),
        `Next round: ${first} acts first. End with \`VOHD_OPTIONS\`, plus \`VOHD_ENV\` if the arena changed.`,
    ];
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
    const spare = previewSpare(state, playerMessage);
    const [pc, ...companions] = state.party;
    const lines = [
        '## Rule: [VOHAD ENGINE]\nNumbers are final. Never invent or narrate them.',
        `PC: ${memberLine(pc)} | LV ${lv} (${state.kills} kills, atmosphere: ${lvAtmosphere(lv)}) | ${money(state.gold, state.currency)}${state.currency ? '' : ' (name currency with `VOHD_SETUP`)'}`,
        `Party: ${companions.length ? companions.map(memberLine).join('; ') : 'none'}`,
        `Inventory: ${state.inventory.length ? state.inventory.map(itemLine).join('; ') : 'empty'}`,
    ];
    const combat = state.combat;
    if (combat) {
        const phase = { player: 'PLAYER PHASE', enemy: 'ENEMY TURN', defense: 'DEFENSE PHASE' }[combat.phase];
        lines.push(`Combat: ${combat.cls} | Round ${combat.round} | ${phase}`);
        if (combat.theme) lines.push(`Encounter theme: ${combat.theme} (keep it until the fight ends)`);
        lines.push(`Enemies: ${combat.enemies.map((enemy) => enemyLine(enemy, combat.cls, spare)).join('; ')}`);
        lines.push(envLine(combat.env));
        if (combat.phase === 'player') {
            const done = state.party.filter((m) => combat.acted.includes(m.name)).map((m) => m.name);
            const order = waitingMembers(state).map((m) => m.name);
            lines.push(`Turn order left: ${order.join(' → ')}${done.length ? ` (done: ${done.join(', ')})` : ''}`);
        }
        const attacksDue = combat.phase !== 'player' || (waitingMembers(state).length <= 1 && spare?.remaining.length !== 0);
        const habits = attacksDue ? defenseLog(state, combat.phase === 'defense' ? [...new Set(combat.attacks.flatMap((attack) => attack.hits.map((hit) => hit.name)))] : null) : '';
        if (habits) lines.push(habits);
        if (!activeEnemies(state).length) lines.push('No enemies remain.');
    }
    const results = (state.lastEvents ?? []).filter((event) => !event.playerOnly);
    if (results.length) {
        lines.push(`Last results: ${results.map((event) => event.text).join(' ')}`);
    }
    lines.push('### YOUR JOB THIS REPLY:', ...jobLines(state, playerMessage, encounter, spare).map((line) => `* ${line}`));
    return lines.join('\n');
}

/** Turn-by-turn state for SillyTavern's music and effects. */
export function fxStateFromEngine(state) {
    const combat = state.combat;
    const outcome = combat || state.gameOver ? null : state.aftermath?.outcome ?? null;
    return {
        inCombat: Boolean(combat),
        isDefense: combat?.phase === 'defense',
        isResult: ['victory', 'escape', 'truce'].includes(outcome),
        outcome,
        isGameOver: state.gameOver,
        battleClass: combat?.cls ?? state.aftermath?.cls ?? null,
    };
}
