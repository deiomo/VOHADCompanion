// Continue in a new chat: starts a fresh chat with the party, items, gold, LV and the World
// Trackers carried over, so a long campaign can drop its old messages without losing progress.
// The snapshot is saved in the new chat's metadata (`vohad_carry`); the engine and the trackers
// start from it before reading any message.

import { getContext } from '../../../../extensions.js';
import { money } from './engine/rules.js';
import { engineSnapshot, refreshEngine } from './combatEngine.js';
import { currentWorldSnapshot, refreshWorld } from './worldTrackers.js';

let busy = false;

function escapeHtml(text) {
    return String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]));
}

/** The confirm popup's list of what carries (pure, so it can be tested). */
export function describeCarry(engine, world) {
    const lines = [];
    if (engine) {
        const party = engine.party.map((m) => `${m.name} ${m.hp}/${m.maxHp} HP`).join(', ');
        lines.push(`Party: ${party}`);
        lines.push(`${engine.kills} kills · ${money(engine.gold, engine.currency)}`);
        const items = engine.inventory.filter((i) => i.qty > 0);
        lines.push(items.length ? `Items: ${items.map((i) => `${i.name} ×${i.qty}`).join(', ')}` : 'Items: none');
    }
    if (world) {
        const count = (list, one, many) => `${list.length} ${list.length === 1 ? one : many}`;
        lines.push(`World Trackers: ${[world.scene ? 'the scene' : '', count(world.npcs, 'NPC', 'NPCs'), count(world.locations, 'place', 'places'), count(world.news, 'news item', 'news items')].filter(Boolean).join(', ')}`);
    }
    return lines;
}

/**
 * Wand menu, `/vohad continue` and the HUD's Party & items panel.
 * @returns {Promise<boolean>} true when a new chat was started with the carry.
 */
export async function continueInNewChat() {
    if (busy) return false;
    const context = getContext();
    if (!context.getCurrentChatId?.()) {
        toastr.info('Open a chat first.', 'VOHAD');
        return false;
    }
    const { snapshot: engine, reason } = engineSnapshot();
    if (reason) {
        toastr.warning(reason, 'VOHAD');
        return false;
    }
    const world = currentWorldSnapshot();
    if (!engine && !world) {
        toastr.info('Nothing to carry yet: the combat engine and the World Trackers have no state in this chat.', 'VOHAD');
        return false;
    }

    const lines = describeCarry(engine, world).map((line) => `<li>${escapeHtml(line)}</li>`).join('');
    const html = `<div class="vohad-carry-popup">
        <h3>Continue in a new chat</h3>
        <p>Starts a new chat with ${escapeHtml(context.name2 || 'this character')}. This carries over:</p>
        <ul>${lines}</ul>
        <p class="vohad-muted">The old chat stays as it is. The story text does not carry: the AI starts from the greeting, so say in your first message where things stand. Your per-chat battle choices come along too.</p>
    </div>`;
    const answer = await context.callGenericPopup(html, context.POPUP_TYPE?.CONFIRM ?? 2, '', { okButton: 'Start the new chat', cancelButton: 'Cancel' });
    if (answer !== (context.POPUP_RESULT?.AFFIRMATIVE ?? 1)) return false;

    busy = true;
    try {
        const fromId = context.getCurrentChatId();
        const choices = context.chatMetadata?.vohad ? { ...context.chatMetadata.vohad } : null;
        const pins = context.chatMetadata?.vohad_npc_pins ? { ...context.chatMetadata.vohad_npc_pins } : null;
        await context.executeSlashCommandsWithOptions('/newchat', { handleParserErrors: true, handleExecutionErrors: true });
        // ST swaps the metadata object for the new chat: read the context again.
        const fresh = getContext();
        const newId = fresh.getCurrentChatId?.();
        if (!newId || newId === fromId) {
            toastr.error('Could not start a new chat.', 'VOHAD');
            return false;
        }
        const meta = fresh.chatMetadata;
        meta.vohad_carry = { v: 1, engine, world, from: String(fromId), at: new Date().toISOString() };
        if (choices) meta.vohad = choices;
        if (pins) meta.vohad_npc_pins = pins;
        await fresh.saveMetadata();
        refreshEngine();
        refreshWorld();
        toastr.success('New chat started. Your party, items and trackers came along.', 'VOHAD');
        return true;
    } catch (error) {
        console.error('[VOHAD Companion] Continue in a new chat failed.', error);
        toastr.error(`Could not continue in a new chat: ${error?.message ?? error}`, 'VOHAD');
        return false;
    } finally {
        busy = false;
    }
}
