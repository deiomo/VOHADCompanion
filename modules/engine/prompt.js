// Turns the engine state into the short block the AI reads before every reply.

import { activeEnemies, currentActor, getLv, waitingMembers } from './core.js';
import { lvAtmosphere } from './rules.js';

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

function jobText(state) {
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
        return lines.join(' ');
    }
    if (combat.phase === 'player') {
        const actor = currentActor(state);
        const waiting = waitingMembers(state);
        const isLast = waiting.length === 1;
        const lines = [
            `It is ${actor.name}'s turn. Resolve ONLY ${actor.name}'s action from the player's message and write exactly one action tag with "actor":"${actor.name}" (VOHD_FIGHT, VOHD_ACT, VOHD_ITEM, VOHD_SPARE or VOHD_SKIP).`,
            'Narrate the attempt but never state damage, HP or MERCY numbers, or whether a foe falls: the engine announces results.',
        ];
        if (isLast) {
            lines.push('This is the last party turn this round: if any enemy is still active afterward, describe each active enemy\'s incoming attack and write one VOHD_ATTACK per attacking enemy.', ENV_ASK);
        } else {
            lines.push(`Then stop. ${waiting[1].name} acts next: end with VOHD_OPTIONS of ACT ideas for ${waiting[1].name}.`);
            if (!combat.env) lines.push(ENV_ASK);
        }
        return lines.join(' ');
    }
    if (combat.phase === 'enemy') {
        return `Every party member has acted. Describe each active enemy's incoming attack (target and how it moves) and write one VOHD_ATTACK per attacking enemy. Do not resolve the attacks yet. ${ENV_ASK}`;
    }
    const incoming = combat.attacks.map((attack) => `${attack.attacker}'s ${attack.name} → ${attack.hits.map((hit) => hit.name).join(', ')}`).join('; ');
    const first = state.party.find((member) => !member.downed)?.name ?? 'the party';
    return `DEFENSE: incoming ${incoming}. Judge how well the player's defense answers each attack and write one VOHD_DEFEND with a verdict (full, glancing, clean or counter) for every target. Do not state damage numbers. Then begin the next round: ${first} acts first; end with VOHD_OPTIONS, and with VOHD_ENV if the arena changed.`;
}

/** The engine block sent to the AI before each reply. */
export function buildStatePrompt(state) {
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
        lines.push(`Enemies: ${combat.enemies.map((enemy) => enemyLine(enemy, combat.cls)).join('; ')}`);
        lines.push(envLine(combat.env));
        if (combat.phase === 'player') {
            const done = state.party.filter((m) => combat.acted.includes(m.name)).map((m) => m.name);
            const order = waitingMembers(state).map((m) => m.name);
            lines.push(`Turn order left: ${order.join(' → ')}${done.length ? ` (done: ${done.join(', ')})` : ''}`);
        }
        if (!activeEnemies(state).length) lines.push('No enemies remain.');
    }
    if (state.lastEvents?.length) {
        lines.push(`Last results: ${state.lastEvents.map((event) => event.text).join(' ')}`);
    }
    lines.push(`YOUR JOB THIS REPLY: ${jobText(state)}`);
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
