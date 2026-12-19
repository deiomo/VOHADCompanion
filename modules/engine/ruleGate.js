// Sends only the battle rules a reply needs. The Fancy preset wraps phase-specific rule prompts in
//   <!-- VOHAD rules: turn, defense --> ... <!-- /VOHAD rules -->
// and the extension drops the blocks whose phases don't match this reply. The rules stay in the
// preset, so editing them needs no extension update. Blocks without markers are always sent.

import { activeEnemies, previewSpare, waitingMembers } from './core.js';

/** Phases a block can name. "combat" matches any reply during a fight. */
export const RULE_PHASES = ['story', 'aftermath', 'combat', 'turn', 'attack', 'defense', 'climax'];

// The body can't contain another start marker, so a block whose end marker was deleted doesn't
// swallow the next block: its start marker is dropped and its text is kept.
const BLOCK = /<!--\s*VOHAD rules:\s*([^>]*?)\s*-->((?:(?!<!--\s*VOHAD rules:)[\s\S])*?)<!--\s*\/\s*VOHAD rules\s*-->[ \t]*(\n?)/gi;
const LONE_MARKER = /<!--\s*\/?\s*VOHAD rules\b[^>]*-->[ \t]*\n?/gi;

/**
 * What the next reply has to do, as rule phases.
 * @param {object} state engine state
 * @param {string} [playerMessage] the message the reply answers
 * @returns {Set<string>}
 */
export function rulePhases(state, playerMessage = '') {
    const phases = new Set();
    const combat = state?.combat;
    if (!combat || state.gameOver) {
        phases.add('story');
        if (state?.aftermath && !state.gameOver) phases.add('aftermath');
        return phases;
    }
    phases.add('combat');
    if (combat.cls === 'CLIMAX BATTLE' || combat.cls === 'BATTLE OF HOPES AND DREAMS') phases.add('climax');
    if (combat.phase === 'player') {
        phases.add('turn');
        // The last party turn (or a Team ACT that may use up the round) also asks for the enemy attacks.
        const waiting = waitingMembers(state).length;
        const spare = previewSpare(state, playerMessage);
        const attacksDue = spare
            ? spare.remaining.length > 0 && waiting === 1
            : waiting <= 1 || /\bteam\b/i.test(String(playerMessage ?? ''));
        if (attacksDue) phases.add('attack');
    } else if (combat.phase === 'enemy') {
        phases.add('attack');
    } else {
        // Judge the defense, then start the next round (VOHD_OPTIONS for whoever acts first).
        phases.add('defense');
        phases.add('turn');
    }
    if (!activeEnemies(state).length) phases.add('aftermath');
    return phases;
}

function parsePhases(list) {
    return String(list ?? '').toLowerCase().split(/[\s,;|]+/).filter(Boolean);
}

/**
 * Keeps or drops each marked block in one piece of text.
 * @param {string} text
 * @param {Set<string>|null} phases null keeps every block (only the markers are removed)
 */
export function gateText(text, phases) {
    if (typeof text !== 'string' || !text.includes('VOHAD rules')) return text;
    const out = text.replace(BLOCK, (_match, list, body, newline) => {
        const wanted = parsePhases(list);
        // A block that names no known phase is kept, so a typo never hides rules.
        const known = wanted.filter((phase) => RULE_PHASES.includes(phase));
        const keep = !phases || !known.length || known.some((phase) => phases.has(phase));
        return keep ? body.replace(/^[ \t]*\n/, '').replace(/\n[ \t]*$/, '') + newline : '';
    });
    return out.replace(LONE_MARKER, '');
}

/**
 * Applies gateText to an outgoing chat-completion message list (mutated in place), removing
 * system messages left empty.
 * @param {Array<{role?: string, content?: unknown}>} messages
 * @param {Set<string>|null} phases
 * @returns {number} characters removed
 */
export function gateMessages(messages, phases) {
    if (!Array.isArray(messages)) return 0;
    let removed = 0;
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i];
        if (!message || typeof message !== 'object') continue;
        if (typeof message.content === 'string') {
            const before = message.content.length;
            message.content = gateText(message.content, phases);
            removed += before - message.content.length;
            if (message.role === 'system' && before && !message.content.trim()) messages.splice(i, 1);
        } else if (Array.isArray(message.content)) {
            for (const part of message.content) {
                if (part && typeof part.text === 'string') {
                    const before = part.text.length;
                    part.text = gateText(part.text, phases);
                    removed += before - part.text.length;
                }
            }
        }
    }
    return removed;
}
