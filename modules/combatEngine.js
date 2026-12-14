// Connects the pure engine to SillyTavern: replays the chat, feeds the AI, draws the HUD.

import { extension_prompt_roles, extension_prompt_types, saveSettingsDebounced } from '../../../../../script.js';
import { getContext } from '../../../../extensions.js';
import { replayChat, findMember } from './engine/core.js';
import { buildStatePrompt, fxStateFromEngine } from './engine/prompt.js';
import { renderHud, renderMessageResults, removeHud } from './engineHud.js';

const PROMPT_KEY = 'vohad_engine_state';
const tagCache = new WeakMap();

export const ENGINE_DEFAULTS = {
    enabled: false,
    baseMaxHp: 20,
    currency: 'G',
    sendOnClick: true,
    showResults: true,
    battleBox: true,
    hudCollapsed: false,
    depth: 0,
    noGameOver: false,
};

let getSettingsRef = () => ({ engine: ENGINE_DEFAULTS });
let latest = null;
let renderTimer = null;

function engineSettings() {
    return getSettingsRef().engine ?? ENGINE_DEFAULTS;
}

function isOn() {
    const settings = getSettingsRef();
    return Boolean(settings.enabled && settings.engine?.enabled);
}

/** Replays the chat (optionally stopping early) into the engine state. */
export function computeEngine(upTo) {
    const context = getContext();
    const settings = engineSettings();
    return replayChat(context.chat ?? [], {
        pcName: context.name1,
        baseMaxHp: Number(settings.baseMaxHp) || ENGINE_DEFAULTS.baseMaxHp,
        currency: settings.currency || ENGINE_DEFAULTS.currency,
        noGameOver: Boolean(settings.noGameOver),
        upTo,
        tagCache,
    });
}

function setPrompt(text) {
    const depth = Math.max(0, Math.min(4, Number(engineSettings().depth) || 0));
    getContext().setExtensionPrompt(PROMPT_KEY, text, extension_prompt_types.IN_CHAT, depth, false, extension_prompt_roles.SYSTEM);
}

/**
 * Runs before every generation: the AI sees the state as of the messages it is answering.
 * Registered as the manifest's generate_interceptor.
 */
export async function engineInterceptor(_chat, _contextSize, _abort, type) {
    if (!isOn()) {
        setPrompt('');
        return;
    }
    const chat = getContext().chat ?? [];
    const dropLast = (type === 'swipe' || type === 'continue') && chat.length && !chat[chat.length - 1].is_user;
    const upTo = dropLast ? chat.length - 2 : chat.length - 1;
    const { state } = computeEngine(dropLast ? upTo : undefined);
    const answering = chat[upTo];
    setPrompt(buildStatePrompt(state, { playerMessage: answering?.is_user ? answering.mes : '' }));
}

function sendCommand(text, autoSend) {
    const textarea = document.getElementById('send_textarea');
    if (!textarea) return;
    textarea.value = text;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    const sendButton = document.getElementById('send_but');
    const canSend = autoSend && engineSettings().sendOnClick && sendButton && getComputedStyle(sendButton).display !== 'none';
    if (canSend) {
        sendButton.click();
    } else {
        textarea.focus();
        textarea.setSelectionRange(text.length, text.length);
    }
}

function draw() {
    const settings = engineSettings();
    const on = isOn();
    renderMessageResults(latest?.events ?? new Map(), {
        enabled: on && settings.showResults,
        battle: on && settings.battleBox !== false ? latest?.battle : null,
        inBattle: on && Boolean(latest?.state?.combat),
    });
    renderHud(latest?.state, {
        enabled: on,
        collapsed: settings.hudCollapsed,
        send: sendCommand,
        onToggle: () => {
            // Read the settings again: SillyTavern may have replaced the object since this draw.
            const current = engineSettings();
            current.hudCollapsed = !current.hudCollapsed;
            saveSettingsDebounced();
            draw();
        },
    });
}

/**
 * Recomputes the state and schedules a redraw.
 * @returns {object|null} combat state for music/FX, or null to fall back to the old markers.
 */
export function refreshEngine() {
    if (!isOn()) {
        latest = null;
        setPrompt('');
        removeHud();
        renderMessageResults(new Map(), { enabled: false, battle: null, inBattle: false });
        return null;
    }
    latest = computeEngine();
    setPrompt(buildStatePrompt(latest.state));
    clearTimeout(renderTimer);
    renderTimer = setTimeout(draw, 30);
    return latest.state.usesEngine ? fxStateFromEngine(latest.state) : null;
}

/** Records a manual correction on the last message, then saves the chat. */
async function addFix(fix) {
    const context = getContext();
    const message = context.chat?.[context.chat.length - 1];
    if (!message) throw new Error('Start a chat first.');
    message.extra ??= {};
    message.extra.vohad_fixes = [...(message.extra.vohad_fixes ?? []), fix];
    await context.saveChat();
    refreshEngine();
}

/** Ends engine combat (used by Stop / Reset Battle). */
export async function resetEngineBattle() {
    if (isOn() && latest?.state.combat) await addFix({ op: 'end' });
}

const USAGE = [
    '/vohad state: show what the AI is told',
    '/vohad hp <name> <n>, /vohad maxhp <name> <n>: set HP (party member or enemy)',
    '/vohad mercy <enemy> <n>: set MERCY %',
    '/vohad gold <n>, /vohad kills <n>',
    '/vohad give <item> [x<qty>] [heal <n>] [cure], /vohad take <item> [x<qty>]',
    '/vohad join <name> [maxhp], /vohad leave <name>',
    '/vohad end: stop the current battle, /vohad revive: undo a game over',
].join('\n');

function splitNameNumber(words) {
    const value = Number(words[words.length - 1]);
    return Number.isFinite(value) ? { name: words.slice(0, -1).join(' '), value } : { name: words.join(' '), value: null };
}

/** Parses "/vohad ..." into a fix. Exported for tests. */
export function parseFixCommand(input) {
    const words = String(input ?? '').trim().split(/\s+/).filter(Boolean);
    const op = (words.shift() ?? '').toLowerCase();
    switch (op) {
        case 'hp': case 'maxhp': case 'mercy': {
            const { name, value } = splitNameNumber(words);
            if (value === null) return null;
            return { op, target: name || 'PC', value };
        }
        case 'gold': case 'kills': {
            const value = Number(words[0]);
            return Number.isFinite(value) ? { op, value } : null;
        }
        case 'give': case 'take': {
            const fix = { op, qty: 1 };
            const nameWords = [];
            for (let i = 0; i < words.length; i++) {
                const word = words[i];
                const qty = word.match(/^[x×](\d+)$/i);
                if (qty) fix.qty = Number(qty[1]);
                else if (word.toLowerCase() === 'heal' && Number.isFinite(Number(words[i + 1]))) fix.heal = Number(words[++i]);
                else if (word.toLowerCase() === 'cure') fix.cure = true;
                else nameWords.push(word);
            }
            fix.item = nameWords.join(' ');
            return fix.item ? fix : null;
        }
        case 'join': {
            const { name, value } = splitNameNumber(words);
            return name ? { op, name, maxHp: value ?? undefined } : null;
        }
        case 'leave':
            return words.length ? { op, name: words.join(' ') } : null;
        case 'end': case 'revive':
            return { op };
        default:
            return null;
    }
}

function registerCommand() {
    const { SlashCommandParser, SlashCommand, SlashCommandArgument, ARGUMENT_TYPE } = getContext();
    if (!SlashCommandParser?.addCommandObject) return;
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'vohad',
        returns: 'the engine state text for "state", otherwise nothing',
        unnamedArgumentList: [
            SlashCommandArgument.fromProps({ description: 'what to do, e.g. "hp Rowan 20"', typeList: [ARGUMENT_TYPE.STRING], isRequired: true }),
        ],
        helpString: `<div>VOHAD Companion combat engine: check or correct the game state. Fixes are saved on the latest message.</div><pre>${USAGE}</pre>`,
        callback: async (_args, value) => {
            const text = String(value ?? '').trim();
            if (!isOn()) {
                toastr.warning('Turn on the combat engine in Extensions → VOHAD Companion first.');
                return '';
            }
            if (!text || text.toLowerCase() === 'state') {
                const prompt = buildStatePrompt(computeEngine().state);
                await getContext().callGenericPopup(`<pre class="vohad-state-popup">${escapeHtml(prompt)}</pre>`, 1);
                return prompt;
            }
            const fix = parseFixCommand(text);
            if (!fix) {
                toastr.error(USAGE.replace(/\n/g, '<br>'), 'VOHAD: unknown command', { escapeHtml: false });
                return '';
            }
            if (fix.op === 'hp' || fix.op === 'maxhp') {
                const { state } = computeEngine();
                const known = findMember(state, fix.target) || state.combat?.enemies.some((e) => e.name.toLowerCase().includes(fix.target.toLowerCase()));
                if (!known) {
                    toastr.error(`No party member or enemy called "${fix.target}".`, 'VOHAD');
                    return '';
                }
            }
            await addFix(fix);
            return '';
        },
    }));
}

function escapeHtml(text) {
    return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]));
}

export function initEngine(getSettings) {
    getSettingsRef = getSettings;
    globalThis.vohadEngineInterceptor = engineInterceptor;
    try {
        registerCommand();
    } catch (error) {
        console.error('[VOHAD Companion] Could not register /vohad.', error);
    }
}

/** Redraws without recomputing (after ST re-renders messages). */
export function redrawEngine() {
    if (!isOn() || !latest) return;
    clearTimeout(renderTimer);
    renderTimer = setTimeout(draw, 30);
}
