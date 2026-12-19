// Draws the engine's battle HUD above the chat box and the result lines under messages.
// Everything is built with DOM calls and textContent: names come from the AI.

import { activeEnemies, currentActor, getLv, recapLine, waitingMembers } from './engine/core.js';
import { money, normalizePartySize, statusInfo } from './engine/rules.js';
import { hasIcon, pixelSvg } from './pixelIcons.js';
import { placeHud } from './hudWindow.js';

const HUD_ID = 'vohad-hud';
// Result breakdowns the player opened, by message, line and text.
const openDetails = new Set();
const renderedResults = new WeakMap();
const ui = { choicesClosed: null, statusOpen: null, menu: null, turnKey: null, detailsOpen: false, chatOpen: false, recapClosed: null, focusKey: null, viaKeyboard: false };

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function button(label, className, onClick, { disabled = false, title = '' } = {}) {
    const node = el('button', className, label);
    node.type = 'button';
    node.disabled = disabled;
    if (title) node.title = title;
    node.addEventListener('click', onClick);
    return node;
}

/** The pixel heart that marks the chosen command or option. */
function heart() {
    const node = el('span', 'vohad-heart');
    node.innerHTML = pixelSvg('HEART');
    return node;
}

/** A big command (FIGHT, ACT…): pixel icon, swapped for the heart while chosen or hovered. */
function commandButton(label, className, onClick, options = {}, icon = label) {
    const node = button('', `vohad-menu-btn ${className}`.trim(), onClick, options);
    if (hasIcon(icon)) {
        const ico = el('span', 'vohad-ico');
        ico.innerHTML = pixelSvg(icon);
        node.append(ico, heart());
    }
    node.append(el('span', 'vohad-menu-label', label));
    node.setAttribute('aria-label', label);
    node.dataset.vohadKey = `cmd:${label}`;
    return node;
}

/** A menu choice written like "* Compliment the sash"; the heart replaces the star. */
function optionButton(label, onClick, { className = '', ...options } = {}) {
    const node = button('', `vohad-option ${className}`.trim(), onClick, options);
    const mark = el('span', 'vohad-opt-mark');
    mark.append(el('span', 'vohad-opt-star', '*'), heart());
    node.append(mark, el('span', 'vohad-opt-label', label));
    return node;
}

/** A top-row label with a shorter form for phones (style.css shows one or the other). */
function setLabel(node, long, short) {
    node.textContent = '';
    node.append(el('span', 'vohad-long', long), el('span', 'vohad-short', short));
    node.setAttribute('aria-label', long);
    return node;
}

const ENCOUNTER_LABELS = { off: 'Off', normal: 'Normal', anywhere: 'Anywhere', chaos: 'Chaos', custom: 'Custom' };

/**
 * This chat's own encounter and NSFW choices (saved in the chat), as pixel buttons.
 * @param {{choices: {encounters: string, nsfw: string}, defaults: {encounters: string, nsfw: boolean}, onChoice: Function}} chat
 */
function renderChatPanel(chat) {
    const box = el('div', 'vohad-chat-panel');
    box.append(el('div', 'vohad-hud-label', 'THIS CHAT\'S BATTLES'));
    const row = (label, key, options) => {
        const line = el('div', 'vohad-chat-row');
        line.append(el('span', 'vohad-chat-label', label));
        const group = el('div', 'vohad-chat-choices');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', label);
        for (const [value, text] of options) {
            const selected = chat.choices[key] === value;
            const choice = button(text, `vohad-chip${selected ? ' is-selected' : ''}`, () => chat.onChoice(key, value));
            choice.setAttribute('aria-pressed', String(selected));
            choice.dataset.vohadKey = `chat:${key}:${value}`;
            group.append(choice);
        }
        line.append(group);
        box.append(line);
    };
    row('Random encounters', 'encounters', [
        ['default', `Settings (${ENCOUNTER_LABELS[chat.defaults.encounters] ?? chat.defaults.encounters})`],
        ['off', 'Off'], ['normal', 'Normal'], ['anywhere', 'Anywhere'], ['chaos', 'Chaos'],
    ]);
    row('NSFW battles', 'nsfw', [
        ['default', `Settings (${chat.defaults.nsfw ? 'On' : 'Off'})`],
        ['on', 'On'], ['off', 'Off'],
    ]);
    box.append(el('div', 'vohad-hint', 'Saved with this chat only. Encounters already rolled stay as they were. NSFW battles also need the preset\'s Horny Enemies prompt on.'));
    return box;
}

const OUTCOME_LABELS = { victory: 'VICTORY', truce: 'TRUCE', escape: 'ESCAPED', defeat: 'DEFEATED' };

/** The after-battle recap: shown until the next reply, or until you close it. */
function renderRecap(state, keyboard) {
    const after = state.aftermath;
    const recap = after.recap;
    const box = el('div', `vohad-recap is-${recap.outcome}`);
    box.setAttribute('role', 'status');
    box.setAttribute('aria-label', `Battle recap: ${recapLine(recap)}`);
    const head = el('div', 'vohad-battle-head');
    head.append(el('span', 'vohad-recap-outcome', OUTCOME_LABELS[recap.outcome] ?? recap.outcome.toUpperCase()));
    head.append(el('span', 'vohad-round', `${recap.cls} · ${recap.rounds} ${recap.rounds === 1 ? 'ROUND' : 'ROUNDS'}`));
    box.append(head);
    const loot = [];
    if (after.gold) loot.push(`+${money(after.gold, state.currency)}`);
    if (after.drop) loot.push('Something dropped!');
    if (loot.length) box.append(el('div', 'vohad-recap-loot', loot.join(' · ')));
    const grid = el('div', 'vohad-recap-grid');
    for (const [label, value] of [['DEALT', recap.dealt], ['TAKEN', recap.taken], ['HEALED', recap.healed], ['ITEMS', recap.items], ['DOWNED', recap.downs]]) {
        const cell = el('div', 'vohad-recap-cell');
        cell.append(el('span', 'vohad-recap-num', String(value)), el('span', 'vohad-recap-label', label));
        grid.append(cell);
    }
    box.append(grid);
    for (const [label, names] of [['SPARED', recap.spared], ['DEFEATED', recap.defeated], ['KILLED', recap.killed]]) {
        if (!names.length) continue;
        const line = el('div', 'vohad-recap-foes');
        line.append(el('span', 'vohad-recap-label', label), el('span', '', ` ${names.join(', ')}`));
        box.append(line);
    }
    const close = button('OK', 'vohad-hud-toggle vohad-recap-close', () => {
        ui.recapClosed = recapKey(after);
        refreshHud();
    }, { title: 'Close the recap (it is also under the reply)' });
    close.dataset.vohadKey = 'recap-ok';
    if (keyboard) close.title += ' · Esc';
    box.append(close);
    return box;
}

function recapKey(after) {
    return `${after.at ?? ''}|${recapLine(after.recap)}`;
}

/** The numbered choices the last story reply ended with, as buttons. */
function renderChoices(choices, send) {
    const box = el('div', 'vohad-choices');
    const head = el('div', 'vohad-choices-head');
    head.append(el('span', 'vohad-hud-label', 'WHAT WILL YOU DO?'));
    const close = button('×', 'vohad-hud-toggle vohad-choices-close', () => {
        ui.choicesClosed = choices.key;
        refreshHud();
    }, { title: 'Hide these choices' });
    close.setAttribute('aria-label', 'Hide these choices');
    head.append(close);
    box.append(head);
    const list = el('div', 'vohad-option-list');
    choices.list.forEach((choice, n) => {
        const option = optionButton(`${n + 1}. ${choice}`, () => send(choice, true), { className: 'vohad-choice', title: 'Send this as your next move' });
        list.append(option);
    });
    box.append(list);
    return box;
}

function bar(value, max, className) {
    const outer = el('div', `vohad-bar ${className}`);
    const inner = el('div', 'vohad-bar-fill');
    inner.style.width = `${max > 0 ? Math.round((Math.max(0, value) / max) * 100) : 0}%`;
    outer.append(inner);
    outer.setAttribute('role', 'img');
    outer.setAttribute('aria-label', `${value} of ${max}`);
    return outer;
}

/**
 * Status chips; tapping one explains it underneath (ui.statusOpen remembers which).
 * @returns {HTMLElement|null}
 */
function statusChips(entity, isEnemy) {
    const entries = Object.entries(entity.statuses ?? {});
    if (!entries.length) return null;
    const box = el('div', 'vohad-status');
    for (const [name, turns] of entries) {
        const key = `${isEnemy ? 'e' : 'p'}|${entity.name}|${name}`;
        const open = ui.statusOpen === key;
        const chip = button(`${name} ${turns}t`, `vohad-status-chip${open ? ' is-open' : ''}`, () => {
            ui.statusOpen = open ? null : key;
            ui.focusKey = `status:${key}`;
            refreshHud();
        }, { title: `${name}: ${statusInfo(name, isEnemy)}` });
        chip.dataset.vohadKey = `status:${key}`;
        chip.setAttribute('aria-expanded', String(open));
        chip.setAttribute('aria-label', `${name}, ${turns} turn${turns > 1 ? 's' : ''} left. Explain`);
        box.append(chip);
        if (open) {
            const left = `${turns} turn${turns > 1 ? 's' : ''} left`;
            box.append(el('div', 'vohad-status-info', `${name} (${entity.name}, ${left}): ${statusInfo(name, isEnemy)}`));
        }
    }
    return box;
}

function summaryLine(state) {
    const pc = state.party[0];
    return `${pc.name}  HP ${pc.hp}/${pc.maxHp}  ·  LV ${getLv(state)}  ·  ${money(state.gold, state.currency)}`;
}

function renderDetails(state, { onContinue = null } = {}) {
    const box = el('div', 'vohad-hud-details');
    const party = el('div', 'vohad-hud-section');
    party.append(el('div', 'vohad-hud-label', `PARTY · ${state.party.length}/${normalizePartySize(state.maxPartySize)}`));
    for (const member of state.party) {
        const row = el('div', 'vohad-member-row');
        row.append(el('span', 'vohad-name', member.name + (member.downed ? ' (DOWNED)' : '')));
        row.append(bar(member.hp, member.maxHp, 'vohad-bar-hp'));
        row.append(el('span', 'vohad-num', `${member.hp}/${member.maxHp}`));
        const status = statusChips(member, false);
        if (status) row.append(status);
        party.append(row);
    }
    const items = el('div', 'vohad-hud-section');
    items.append(el('div', 'vohad-hud-label', `INVENTORY · ${state.kills} kills · LV ${getLv(state)}`));
    if (!state.inventory.length) items.append(el('div', 'vohad-muted', 'Empty'));
    for (const item of state.inventory) {
        const effects = [item.heal ? `heals ${item.heal}` : '', item.cure ? 'cures' : '', item.status ? item.status : ''].filter(Boolean).join(', ');
        items.append(el('div', 'vohad-item-row', `${item.name} ×${item.qty}${effects ? `  (${effects})` : ''}`));
    }
    box.append(party, items);
    if (state.carried) box.append(el('div', 'vohad-muted vohad-carried', 'Carried over from an earlier chat.'));
    if (onContinue) {
        const row = el('div', 'vohad-carry-row');
        const go = button('Continue in a new chat', 'vohad-hud-toggle vohad-carry-btn', onContinue, {
            title: 'Start a new chat with this party, these items and the World Trackers carried over (the old chat stays)',
        });
        go.dataset.vohadKey = 'continue';
        row.append(go);
        box.append(row);
    }
    return box;
}

function enemyRow(enemy, cls) {
    const row = el('div', `vohad-enemy vohad-enemy-${enemy.state}`);
    const head = el('div', 'vohad-enemy-head');
    const spareable = enemy.state === 'active' && cls !== 'CLIMAX BATTLE' && enemy.mercy >= 100;
    head.append(el('span', `vohad-name${spareable ? ' is-spareable' : ''}`, enemy.name));
    const tag = enemy.state !== 'active' ? enemy.state.toUpperCase()
        : cls === 'CLIMAX BATTLE' ? 'NO MERCY' : enemy.mercy >= 100 ? 'SPAREABLE' : '';
    if (tag) head.append(el('span', 'vohad-enemy-tag', tag));
    row.append(head);
    const hp = el('div', 'vohad-stat-row');
    hp.append(el('span', 'vohad-stat-label', 'HP'), bar(enemy.hp, enemy.maxHp, 'vohad-bar-hp'), el('span', 'vohad-num', `${enemy.hp}/${enemy.maxHp}`));
    row.append(hp);
    if (cls !== 'CLIMAX BATTLE') {
        const mercy = el('div', 'vohad-stat-row');
        mercy.append(el('span', 'vohad-stat-label', 'MERCY'), bar(enemy.mercy, 100, 'vohad-bar-mercy'), el('span', 'vohad-num', `${enemy.mercy}%`));
        row.append(mercy);
    }
    const status = statusChips(enemy, true);
    if (status) row.append(status);
    return row;
}

function partyStrip(state) {
    const strip = el('div', 'vohad-party-strip');
    const actor = currentActor(state);
    const acted = state.combat?.acted ?? [];
    for (const member of state.party) {
        const chip = el('div', 'vohad-party-chip');
        if (member === actor) chip.classList.add('is-turn');
        if (member.downed) chip.classList.add('is-down');
        if (state.combat?.phase === 'player' && acted.includes(member.name)) chip.classList.add('is-done');
        chip.append(el('span', 'vohad-name', member.name));
        chip.append(bar(member.hp, member.maxHp, 'vohad-bar-hp'));
        chip.append(el('span', 'vohad-num', member.downed ? 'DOWNED' : `${member.hp}/${member.maxHp}`));
        const status = statusChips(member, false);
        if (status) chip.append(status);
        strip.append(chip);
    }
    return strip;
}

function optionRow(title, buttons) {
    const row = el('div', 'vohad-option-row');
    row.append(el('span', 'vohad-option-title', title));
    const list = el('div', 'vohad-option-list');
    list.append(...buttons);
    row.append(list);
    return row;
}

function menuToggle(name) {
    const node = commandButton(name, '', (event) => {
        ui.menu = ui.menu === name ? null : name;
        // Opened from the keyboard (a click with no mouse): go straight to its first choice.
        ui.focusKey = ui.menu && (event?.detail === 0 || ui.viaKeyboard) ? 'opt:0' : `cmd:${name}`;
        refreshHud();
    });
    if (ui.menu === name) node.classList.add('is-selected');
    node.setAttribute('aria-pressed', String(ui.menu === name));
    return node;
}

/** The arena panel: each object, bystander or factor prefills a message that uses it. */
function envPanel(env, prefix, send, ideas = []) {
    const box = el('div', 'vohad-env');
    const text = (rest) => (prefix ? `${prefix} ${rest}` : rest);
    const rows = [['Objects', env?.objects], ['Bystanders', env?.bystanders], ['Factors', env?.factors]];
    let shown = 0;
    for (const [title, list] of rows) {
        if (!list?.length) continue;
        shown++;
        box.append(optionRow(title, list.map((entry) => optionButton(entry, () => send(text(`ENV (${entry}): `), false), { className: 'vohad-env-option', title: 'Describe how you use it, then send' }))));
    }
    if (ideas.length) {
        shown++;
        box.append(optionRow('Ideas', ideas.map((idea) => optionButton(idea, () => send(text(idea), true)))));
    }
    if (!shown) box.append(el('div', 'vohad-muted', 'The arena hasn\'t been described yet. You can still type how you use your surroundings.'));
    box.append(optionRow('Custom', [optionButton('Other…', () => send(text('ENV: '), false), { title: 'Type your own use of the surroundings' })]));
    return box;
}

function playerMenu(state, actor, send) {
    const combat = state.combat;
    const enemies = activeEnemies(state);
    const box = el('div', 'vohad-menu-box');
    const opt = (label, command, autoSend = true, extra = {}) => optionButton(label, () => send(command, autoSend), extra);
    const who = `[${actor.name}]`;

    const row = el('div', 'vohad-menu');
    for (const name of ['FIGHT', 'ACT', 'ITEM', 'MERCY', 'ENV']) row.append(menuToggle(name));
    row.append(commandButton('SKIP', 'vohad-menu-small', () => send(`${who} SKIP (wait)`, true), { title: `${actor.name} waits this turn` }));
    box.append(row);

    const sub = el('div', 'vohad-submenu');
    if (ui.menu === 'FIGHT') {
        sub.append(optionRow('Target', enemies.map((enemy) => opt(enemy.name, `${who} FIGHT → ${enemy.name}`))));
    } else if (ui.menu === 'ACT') {
        for (const enemy of enemies) {
            const ideas = (combat.options?.act?.[enemy.name] ?? []).filter((idea) => idea.toUpperCase() !== 'CHECK');
            sub.append(optionRow(enemy.name, [
                opt('CHECK', `${who} ACT → ${enemy.name}: CHECK`),
                ...ideas.map((idea) => opt(idea, `${who} ACT → ${enemy.name}: ${idea}`)),
                opt('Other…', `${who} ACT → ${enemy.name}: `, false, { title: 'Type your own action' }),
            ]));
        }
        const waiting = new Set(waitingMembers(state).map((m) => m.name));
        const teams = (combat.options?.team ?? []).filter((team) => team.members.includes(actor.name) && team.members.every((n) => waiting.has(n)) && enemies.some((e) => e.name === team.target));
        if (teams.length) {
            sub.append(optionRow('Team', teams.map((team) => opt(`${team.act} (${team.members.join(' + ')})`, `[${team.members.join(' + ')}] TEAM ACT → ${team.target}: ${team.act}`))));
        }
    } else if (ui.menu === 'ITEM') {
        const items = state.inventory.filter((item) => item.qty > 0);
        if (!items.length) sub.append(el('div', 'vohad-muted', 'No items.'));
        for (const item of items) {
            const label = `${item.name} ×${item.qty}`;
            if (item.heal > 0 && state.party.length > 1) {
                sub.append(optionRow(label, state.party.map((member) => opt(`on ${member.name}${member.downed ? ' (DOWNED)' : ''}`, `${who} ITEM → ${item.name} on ${member.name}`))));
            } else {
                sub.append(optionRow(label, [opt('Use', `${who} ITEM → ${item.name}`)]));
            }
        }
    } else if (ui.menu === 'MERCY') {
        sub.append(optionRow('Spare', enemies.map((enemy) => {
            const ready = combat.cls !== 'CLIMAX BATTLE' && enemy.mercy >= 100;
            const label = combat.cls === 'CLIMAX BATTLE' ? `${enemy.name} · locked` : `${enemy.name} · ${enemy.mercy}%`;
            return opt(label, `${who} SPARE → ${enemy.name}`, true, { disabled: !ready, title: ready ? '' : 'MERCY must reach 100%', className: ready ? 'is-spareable' : '' });
        })));
        sub.append(optionRow('Leave', [opt('Flee', `${who} tries to flee`, false), opt('Offer a truce', `${who} offers a truce: `, false)]));
    } else if (ui.menu === 'ENV') {
        sub.append(envPanel(combat.env, who, send, combat.options?.env ?? []));
    }
    if (sub.childElementCount) box.append(sub);
    return box;
}

/**
 * What the targeted members did to defend lately (the AI sees the same list and judges a
 * repeated habit harsher), so the player knows what a fresh idea would be.
 */
function recentDefenses(state) {
    const combat = state.combat;
    const targets = new Set(combat.attacks.flatMap((attack) => attack.hits.map((hit) => hit.name)));
    const rows = [...targets].map((name) => {
        const recent = (combat.defenses ?? []).filter((entry) => entry.name === name).slice(-2);
        return recent.length ? [name, recent] : null;
    }).filter(Boolean);
    if (!rows.length) return null;
    const box = el('div', 'vohad-habits');
    box.title = 'The AI sees this list too: repeating a defense is judged harsher, a new idea on its own merit.';
    box.append(el('div', 'vohad-hud-label', 'YOUR LAST DEFENSES'));
    for (const [name, recent] of rows) {
        const line = el('div', 'vohad-habit-row');
        line.append(el('span', 'vohad-name', name));
        line.append(el('span', 'vohad-habit-moves', recent.map((entry) => `${entry.move} (R${entry.round}${entry.verdict ? `, ${entry.verdict}` : ''})`).join(' · ')));
        box.append(line);
    }
    return box;
}

function defenseMenu(state, send) {
    const box = el('div', 'vohad-menu-box');
    const list = el('div', 'vohad-incoming');
    for (const attack of state.combat.attacks) {
        list.append(el('div', 'vohad-incoming-row', `${attack.attacker}: ${attack.name} → ${attack.hits.map((hit) => hit.name).join(', ')}`));
    }
    box.append(list);
    const habits = recentDefenses(state);
    if (habits) box.append(habits);
    const row = el('div', 'vohad-menu');
    for (const name of ['DODGE', 'BLOCK', 'ITEM']) {
        row.append(commandButton(name, '', () => send(`${name}: `, false), { title: 'Describe how; the clearer the answer to the attack, the better' }));
    }
    row.append(menuToggle('ENV'));
    box.append(row);
    if (ui.menu === 'ENV') box.append(envPanel(state.combat.env, '', send));
    box.append(el('div', 'vohad-hint', 'Describe how you defend against every part of the attack, then send.'));
    return box;
}

let lastArgs = null;

/** The HUD button that has focus, so a redraw can give it back. */
function focusedKey(hud) {
    const active = document.activeElement;
    return hud && active && hud.contains(active) ? active.dataset.vohadKey ?? null : null;
}

/**
 * Numbers the choices the digit keys pick from: the open menu's options, or else the commands.
 * The numbers show only with a keyboard and a mouse (see style.css).
 */
function markKeys(battle, keyboard) {
    const options = [...battle.querySelectorAll('.vohad-option')];
    options.forEach((node, index) => { node.dataset.vohadKey = `opt:${index}`; });
    if (!keyboard) return;
    const level = options.length ? options : [...battle.querySelectorAll('.vohad-menu .vohad-menu-btn')];
    level.filter((node) => !node.disabled).slice(0, 9).forEach((node, index) => {
        const hint = el('span', 'vohad-key', String(index + 1));
        hint.setAttribute('aria-hidden', 'true');
        node.append(hint);
        node.setAttribute('aria-keyshortcuts', String(index + 1));
    });
}

/** Rebuilds the HUD from the latest state. */
export function renderHud(state, { enabled, send, collapsed, onToggle, onUndo, writing = false, keyboard = false, floating = false, canFloat = false, windowRect = null, onLayout = null, onWindowChange = null, chat = null, choices = null, onContinue = null }) {
    lastArgs = { state, enabled, send, collapsed, onToggle, onUndo, writing, keyboard, floating, canFloat, windowRect, onLayout, onWindowChange, chat, choices, onContinue };
    let hud = document.getElementById(HUD_ID);
    const restoreKey = ui.focusKey ?? focusedKey(hud);
    ui.focusKey = null;
    const host = document.getElementById('form_sheld');
    const storyChoices = choices?.list?.length && !state?.combat && !state?.gameOver && !writing ? choices : null;
    if (!enabled || !state || !host || (!state.usesEngine && !state.combat && !storyChoices)) {
        hud?.remove();
        return;
    }
    if (!hud) {
        hud = el('div');
        hud.id = HUD_ID;
        hud.setAttribute('aria-label', 'VOHAD battle HUD');
        host.prepend(hud);
    }
    placeHud(hud, { floating, host, rect: windowRect, onChange: onWindowChange });
    hud.replaceChildren();

    const top = el('div', 'vohad-hud-top');
    top.append(el('span', 'vohad-hud-summary', summaryLine(state)));
    const toggle = button(collapsed ? 'Show' : 'Hide', 'vohad-hud-toggle', onToggle);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.dataset.vohadKey = 'hide';
    const details = button('', 'vohad-hud-toggle', () => {
        ui.detailsOpen = !ui.detailsOpen;
        refreshHud();
    });
    setLabel(details, ui.detailsOpen ? 'Close party & items' : 'Party & items', ui.detailsOpen ? 'Close' : 'Party');
    details.setAttribute('aria-expanded', String(ui.detailsOpen));
    details.dataset.vohadKey = 'details';
    let chatButton = null;
    // Outside battle only: encounters are rolled between fights (and there's Undo in a fight).
    const showChat = Boolean(chat) && !state.combat && !state.gameOver;
    if (showChat) {
        chatButton = button('', `vohad-hud-toggle vohad-hud-chat${chat.overridden ? ' is-set' : ''}`, () => {
            ui.chatOpen = !ui.chatOpen;
            refreshHud();
        }, { title: chat.overridden ? 'This chat\'s battles (this chat has its own encounter or NSFW choices)' : 'This chat\'s battles: encounter and NSFW choices for this chat only' });
        chatButton.textContent = chat.overridden ? '⚙*' : '⚙';
        chatButton.setAttribute('aria-label', chat.overridden ? 'This chat\'s battles (changed for this chat)' : 'This chat\'s battles');
        chatButton.setAttribute('aria-expanded', String(ui.chatOpen));
        chatButton.dataset.vohadKey = 'chat';
    }
    let layout = null;
    if (onLayout && canFloat) {
        layout = button(floating ? 'Dock' : 'Float', 'vohad-hud-toggle vohad-hud-layout', () => onLayout(floating ? 'docked' : 'floating'), {
            title: floating ? 'Put the HUD back above the chat box' : 'Make the HUD a window you can drag (by this bar) and resize (from its corner)',
        });
        layout.dataset.vohadKey = 'layout';
    }
    if (onUndo && (state.combat || state.gameOver)) {
        const undo = button('', 'vohad-hud-toggle vohad-hud-undo', onUndo, {
            disabled: writing,
            title: writing ? 'Wait for the reply to finish' : 'Delete the last reply and your command, to redo the turn',
        });
        setLabel(undo, '↶ Undo', '↶');
        undo.dataset.vohadKey = 'undo';
        top.append(undo);
    }
    top.append(details, ...(chatButton ? [chatButton] : []), ...(layout ? [layout] : []), toggle);
    if (floating) top.title = 'Drag to move · double-click to reset';
    hud.append(top);
    hud.classList.toggle('is-keyboard', Boolean(keyboard));
    const finish = () => {
        const target = restoreKey && hud.querySelector(`[data-vohad-key="${CSS.escape(restoreKey)}"]`);
        if (target && !target.disabled) target.focus({ preventScroll: true });
    };
    if (collapsed) return finish();
    if (ui.detailsOpen) hud.append(renderDetails(state, { onContinue: state.combat || state.gameOver || writing ? null : onContinue }));
    if (showChat && ui.chatOpen) hud.append(renderChatPanel(chat));

    if (state.gameOver) {
        hud.append(el('div', 'vohad-gameover', 'GAME OVER'));
        hud.append(el('div', 'vohad-hint', 'Press ↶ Undo to take back the last turn, or use /vohad revive.'));
        return finish();
    }
    const combat = state.combat;
    if (!combat) {
        ui.menu = null;
        ui.turnKey = null;
        if (state.aftermath?.recap && ui.recapClosed !== recapKey(state.aftermath)) hud.append(renderRecap(state, keyboard));
        if (storyChoices && ui.choicesClosed !== storyChoices.key) hud.append(renderChoices(storyChoices, send));
        return finish();
    }

    const battle = el('div', 'vohad-battle');
    const header = el('div', 'vohad-battle-head');
    const phase = { player: 'PLAYER PHASE', enemy: 'ENEMY TURN', defense: 'DEFENSE' }[combat.phase];
    const cls = el('span', 'vohad-class', combat.cls);
    header.append(cls, el('span', 'vohad-round', `ROUND ${combat.round} · ${phase}`));
    if (combat.theme) {
        const theme = el('span', 'vohad-theme', `THEME: ${combat.theme}`);
        theme.title = 'Rolled with this random encounter; the AI keeps it for the whole fight';
        header.append(theme);
    }
    battle.append(header);

    const enemies = el('div', 'vohad-enemies');
    combat.enemies.forEach((enemy) => enemies.append(enemyRow(enemy, combat.cls)));
    battle.append(enemies);
    battle.append(partyStrip(state));

    const actor = combat.phase === 'player' ? currentActor(state) : null;
    const turnKey = `${combat.round}|${combat.phase}|${actor?.name ?? ''}`;
    if (ui.turnKey !== turnKey) {
        ui.turnKey = turnKey;
        ui.menu = null;
    }
    if (combat.phase === 'player') {
        if (actor) {
            battle.append(el('div', 'vohad-turn', `${actor.name.toUpperCase()}'S TURN`));
            battle.append(playerMenu(state, actor, send));
        }
    } else if (combat.phase === 'enemy') {
        battle.append(el('div', 'vohad-turn', 'THE ENEMIES ARE ABOUT TO MOVE'));
        const row = el('div', 'vohad-menu');
        row.append(commandButton('ENEMY TURN', '', () => send('(Wait for the enemies to make their move.)', true), {}, 'WAIT'));
        battle.append(row);
    } else {
        battle.append(el('div', 'vohad-turn', 'DEFEND YOURSELF'));
        battle.append(defenseMenu(state, send));
    }
    markKeys(battle, keyboard);
    hud.append(battle);
    finish();
}

function refreshHud() {
    if (lastArgs) renderHud(lastArgs.state, lastArgs);
}

export function removeHud() {
    document.getElementById(HUD_ID)?.remove();
}

function isTextField(node) {
    return Boolean(node && (node.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName)));
}

/** The buttons arrow keys move between: the row or the open menu the focused button is in. */
function focusGroup(hud, active) {
    const options = [...hud.querySelectorAll('.vohad-battle .vohad-option')];
    if (options.includes(active)) return options;
    const row = active.closest('.vohad-menu, .vohad-hud-top');
    return row ? [...row.querySelectorAll('button')] : [];
}

/**
 * Battle keys (desktop): 1–9 pick a command, or a choice of the open menu; arrows move between
 * buttons; Escape closes the menu. Digits also work from the empty chat box, except while
 * defending, when you are expected to type. Returns true when the key was used.
 * @param {KeyboardEvent} event
 */
export function handleHudKey(event, { writing = false } = {}) {
    const hud = document.getElementById(HUD_ID);
    const battle = hud?.querySelector('.vohad-battle');
    if (event.key === 'Escape' && hud && hud.contains(document.activeElement) && !(battle && ui.menu)) {
        const close = hud.querySelector('.vohad-recap-close');
        if (ui.chatOpen || close) {
            event.preventDefault();
            if (ui.chatOpen) {
                ui.chatOpen = false;
                ui.focusKey = 'chat';
                refreshHud();
            } else {
                close.click();
            }
            return true;
        }
    }
    if (!battle || !lastArgs?.keyboard || lastArgs.collapsed) return false;
    if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return false;
    if (document.querySelector('dialog[open], .popup[open]')) return false;

    const active = document.activeElement;
    const inHud = hud.contains(active);
    const chatBox = active?.id === 'send_textarea';
    const emptyChatBox = chatBox && !active.value;
    const defending = lastArgs.state?.combat?.phase === 'defense';
    const free = inHud || !isTextField(active) || (emptyChatBox && !defending);

    if (/^[1-9]$/.test(event.key) && free && !writing && !event.shiftKey) {
        const options = [...battle.querySelectorAll('.vohad-option')];
        const level = (options.length ? options : [...battle.querySelectorAll('.vohad-menu .vohad-menu-btn')]).filter((n) => !n.disabled);
        const target = level[Number(event.key) - 1];
        if (!target) return false;
        event.preventDefault();
        target.focus({ preventScroll: true });
        ui.viaKeyboard = true;
        try {
            target.click();
        } finally {
            ui.viaKeyboard = false;
        }
        return true;
    }
    if (event.key === 'Escape' && ui.menu && (inHud || !isTextField(active) || emptyChatBox)) {
        event.preventDefault();
        ui.focusKey = `cmd:${ui.menu}`;
        ui.menu = null;
        refreshHud();
        return true;
    }
    if (inHud && /^Arrow(Left|Right|Up|Down)$/.test(event.key)) {
        const group = focusGroup(hud, active).filter((n) => !n.disabled);
        const index = group.indexOf(active);
        if (index < 0) return false;
        const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
        event.preventDefault();
        group[(index + step + group.length) % group.length].focus();
        return true;
    }
    return false;
}

/**
 * Puts each message's engine results under its text, and gives the messages of a fight the
 * battle look: replies in a black box (results as its last section), commands as slim lines.
 * Only classes are added: the saved text, swipes and edits are untouched.
 * @param {Map<number, object[]>} eventsByIndex
 * @param {{enabled: boolean, battle?: Map<number, string>|null, inBattle?: boolean}} options
 */
export function renderMessageResults(eventsByIndex, { enabled, battle = null, inBattle = false }) {
    // Only loaded messages have DOM nodes. Walk those once, even for a long campaign.
    document.body.classList.toggle('vohad-battle-box', Boolean(battle && inBattle));
    for (const row of document.querySelectorAll('#chat .mes[mesid]')) {
        const id = row.getAttribute('mesid');
        const index = id === '' ? NaN : Number(id);
        const kind = battle?.get(index);
        row.classList.toggle('vohad-battle-command', kind === 'command');
        row.classList.toggle('vohad-battle-reply', kind === 'reply');

        const previous = row.querySelector('.vohad-results');
        const events = enabled && eventsByIndex.get(index);
        const text = events?.length && row.querySelector('.mes_block .mes_text');
        if (!text) {
            previous?.remove();
            continue;
        }
        // A fresh replay can give us new objects for the same results. Keep the original
        // nodes (including focus and open breakdowns) unless the content or row changed.
        const signature = `${index}|${JSON.stringify(events)}`;
        if (previous?.previousElementSibling === text && renderedResults.get(previous) === signature) continue;
        previous?.remove();
        const box = el('div', 'vohad-results');
        box.setAttribute('aria-label', 'VOHAD engine results');
        events.forEach((event, n) => {
            const prefix = event.kind === 'warn' ? 'Engine note: ' : event.kind === 'fix' ? 'Fix: ' : '* ';
            if (!event.detail) {
                box.append(el('div', `vohad-result vohad-result-${event.kind}`, prefix + event.text));
                return;
            }
            // Tap or click a result to see how it was worked out (kept open across redraws).
            const key = `${index}|${n}|${event.text}`;
            const line = el('details', `vohad-result vohad-result-${event.kind} has-detail`);
            const summary = el('summary', '', prefix + event.text);
            summary.title = event.detail;
            line.append(summary, el('div', 'vohad-result-detail', event.detail));
            line.open = openDetails.has(key);
            line.addEventListener('toggle', () => (line.open ? openDetails.add(key) : openDetails.delete(key)));
            box.append(line);
        });
        renderedResults.set(box, signature);
        text.after(box);
    }
}
