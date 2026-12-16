import test from 'node:test';
import assert from 'node:assert/strict';
import { replayChat, snapshotState } from '../modules/engine/core.js';
import { findChoices } from '../modules/engine/choices.js';
import { statusInfo } from '../modules/engine/rules.js';
import { makeStored, replayWorld, snapshotWorld } from '../modules/trackers/core.js';
import { buildDebugReport, redactSettings } from '../modules/debugReport.js';

const ai = (mes) => ({ mes, is_user: false });
const user = (mes) => ({ mes, is_user: true });
const tag = (name, data) => `<!-- VOHD_${name} ${JSON.stringify(data)} -->`;
const play = (chat, opts = {}) => replayChat(chat, { pcName: 'Rowan', ...opts });

// ---------- story choices ----------

test('choices: a numbered list that ends the reply', () => {
    const text = 'The cave splits in two.\n\nWhat will you do?\n1. Go left.\n2. Go right.\n3. **Shout** into the dark.';
    assert.deepEqual(findChoices(text), ['Go left.', 'Go right.', 'Shout into the dark.']);
});

test('choices: inline list after a question, tags after it', () => {
    const text = `Rain falls. *What will you do?* 1. Wait it out. 2. Run for the inn. 3. Dance.\n${tag('GOLD', { change: 0 })}`;
    assert.deepEqual(findChoices(text), ['Wait it out.', 'Run for the inn.', 'Dance.']);
});

test('choices: lists that are not choices are ignored', () => {
    assert.deepEqual(findChoices('Steps:\n1. Mix.\n2. Bake.\n\nThen she left the kitchen and the story went on for a while.'), []);
    assert.deepEqual(findChoices('What now?\n1. Only one option.'), []);
    assert.deepEqual(findChoices('What now?\n1. A.\n3. C.'), []);
    assert.deepEqual(findChoices(''), []);
    assert.deepEqual(findChoices(null), []);
});

test('choices: a short footer after a question\'s list still counts', () => {
    const text = 'The teacup waddles past.\n\n*What will you do?*\n\n1. Follow the teacup.\n2. Ask Hana.\n3. Poke the puddle.\n\n180 Days to New Parallax';
    assert.deepEqual(findChoices(text), ['Follow the teacup.', 'Ask Hana.', 'Poke the puddle.']);
    assert.deepEqual(findChoices(`${text}\n${tag('GOLD', { amount: 0 })}`), ['Follow the teacup.', 'Ask Hana.', 'Poke the puddle.']);
    // Not after a question, too many lines, or too long: the list isn't the reply's end.
    assert.deepEqual(findChoices('Steps:\n1. Mix.\n2. Bake.\n\nShe left.'), []);
    assert.deepEqual(findChoices('What now?\n1. A.\n2. B.\nOne.\nTwo.\nThree.'), []);
    assert.deepEqual(findChoices(`What now?\n1. A.\n2. B.\n\n${'And the story goes on. '.repeat(5)}`), []);
});

// ---------- status explanations ----------

test('status info: engine statuses explain the numbers, others say the AI decides', () => {
    assert.match(statusInfo('BURNING'), /damage at the start of each round/);
    assert.match(statusInfo('poisoned', true), /never below 1 HP/);
    assert.match(statusInfo('CONFUSED', true), /%/);
    assert.match(statusInfo('BOUND', true), /×1\.15/);
    assert.match(statusInfo('SPARKLY'), /AI decides/);
});

// ---------- damage breakdown ----------

test('breakdown: FIGHT, ACT and enemy attacks carry a detail line', () => {
    const chat = [
        ai(tag('ENCOUNTER', { class: 'NORMAL BATTLE', enemies: [{ name: 'Moss', hp: 200 }] })),
        user('FIGHT'), ai(tag('FIGHT', { actor: 'Rowan', target: 'Moss', verdict: 'hit' }) + tag('ATTACK', { attacker: 'Moss', target: 'Rowan', name: 'Spores' })),
        user('dodge'), ai(tag('DEFEND', { results: [{ target: 'Rowan', verdict: 'clean' }] })),
        user('ACT'), ai(tag('ACT', { target: 'Moss', act: 'Compliment', verdict: 'meaningful' })),
    ];
    const { events } = play(chat);
    const all = [...events.values()].flat();
    const fight = all.find((e) => /1d6 rolled/.test(e.detail ?? ''));
    assert.ok(fight, 'FIGHT detail');
    assert.match(fight.detail, /→ \d+/);
    assert.ok(all.some((e) => /rolls \d+–\d+%/.test(e.detail ?? '')), 'ACT detail');
    assert.ok(all.some((e) => /base max HP/.test(e.detail ?? '')), 'attack detail');
    // Plain events stay plain.
    assert.ok(all.some((e) => e.detail === undefined));
});

// ---------- carry-over ----------

function campaign() {
    return [
        ai(tag('JOIN', { name: 'Ari' }) + tag('GIVE', { name: 'Pie', qty: 2, heal: 10 }) + tag('GOLD', { change: 45 })),
        ai(tag('ENCOUNTER', { class: 'NORMAL BATTLE', enemies: [{ name: 'Bug', hp: 1 }] })),
        user('FIGHT'), ai(tag('FIGHT', { actor: 'Rowan', target: 'Bug', verdict: 'hit' })),
    ];
}

test('carry: a snapshot starts a new chat where the old one stood', () => {
    const old = play(campaign()).state;
    assert.equal(old.combat, null);
    const snap = snapshotState(old);
    assert.ok(snap);
    const fresh = play([ai('Hello again.')], { pcName: 'Rowan', carry: JSON.parse(JSON.stringify(snap)) }).state;
    assert.equal(fresh.kills, old.kills);
    assert.equal(fresh.gold, old.gold);
    assert.deepEqual(fresh.party.map((m) => [m.name, m.hp, m.maxHp]), old.party.map((m) => [m.name, m.hp, m.maxHp]));
    assert.deepEqual(fresh.inventory.map((i) => [i.name, i.qty, i.heal]), old.inventory.map((i) => [i.name, i.qty, i.heal]));
    assert.equal(fresh.usesEngine, true);
    assert.equal(fresh.carried, true);
});

test('carry: the PC keeps the new chat\'s name', () => {
    const snap = snapshotState(play(campaign()).state);
    const fresh = play([], { pcName: 'Mira', carry: snap }).state;
    assert.equal(fresh.party[0].name, 'Mira');
    assert.ok(fresh.party.some((m) => m.name === 'Ari'));
});

test('carry: none during a fight or after a game over', () => {
    const fighting = play([ai(tag('ENCOUNTER', { class: 'NORMAL BATTLE', enemies: [{ name: 'Moss', hp: 40 }] }))]).state;
    assert.equal(snapshotState(fighting), null);
    assert.equal(snapshotState({ ...fighting, combat: null, gameOver: true }), null);
    assert.equal(snapshotState(null), null);
});

test('carry: junk in the metadata is cleaned, never trusted', () => {
    const junk = {
        kills: -5, gold: 'lots', currency: '<b>coins</b>\n', hopesUsed: 'yes',
        party: [{ name: 'Rowan', hp: 0, maxHp: 99999, lvBonus: 5000, pc: true }, { name: 'you', hp: 5, maxHp: 10 }, { name: 'Ari', hp: 5, maxHp: 10 }, { name: 'ari', hp: 5, maxHp: 10 },
            { name: 'B', maxHp: 10 }, { name: 'C', maxHp: 10 }, { name: 'D', maxHp: 10 }, { name: 'E', maxHp: 10 }, null, 'text', { name: '' }],
        inventory: [{ name: 'Pie', qty: 500, heal: 5 }, { name: 'pie', qty: 3 }, { name: 'Air', qty: 0 }, { name: 'Wand', qty: 1, status: 'GODMODE' }, null, 7],
    };
    const state = play([], { carry: junk }).state;
    assert.equal(state.kills, 0);
    assert.equal(state.gold, 0);
    assert.doesNotMatch(state.currency, /[<>\n]/);
    assert.equal(state.hopesUsed, false);
    const pc = state.party[0];
    assert.ok(pc.maxHp <= 9999 && pc.hp >= 1 && pc.lvBonus < pc.maxHp);
    assert.equal(state.party.length, 4, 'PC + at most 3 companions');
    assert.ok(!state.party.some((m) => m.name === 'you'));
    assert.equal(state.party.filter((m) => m.name.toLowerCase() === 'ari').length, 1);
    assert.deepEqual(state.inventory.map((i) => [i.name, i.qty]), [['Pie', 99], ['Wand', 1]]);
    assert.equal(state.inventory[1].status, null);
    for (const bad of [null, 'x', 5, [], { party: 'x', inventory: {} }]) assert.doesNotThrow(() => play([ai('hi')], { carry: bad }));
});

test('carry: the carried party plays on in the new chat', () => {
    const snap = snapshotState(play(campaign()).state);
    const chat = [
        ai(tag('ENCOUNTER', { class: 'NORMAL BATTLE', enemies: [{ name: 'Moss', hp: 40 }] })),
        user('FIGHT'), ai(tag('FIGHT', { actor: 'Ari', target: 'Moss', verdict: 'hit' })),
    ];
    const { state } = play(chat, { carry: snap });
    assert.ok(state.combat);
    assert.ok(state.combat.acted.includes('Ari'));
    assert.ok(state.combat.enemies[0].hp < 40);
});

test('carry: World Trackers start from a snapshot', () => {
    const update = { npcs: [{ name: 'Jimble Pebblesworth', role: 'Grocer' }], locations: [{ name: 'Market' }], scene: { location: 'Market', zone: 'safe' } };
    const told = { mes: 'x', is_user: false };
    told.extra = { vohad_world: makeStored(told, update) };
    const old = replayWorld([told]).world;
    const snap = snapshotWorld(old);
    assert.ok(!('updatedAt' in snap.npcs[0]));
    const fresh = replayWorld([{ mes: 'hi', is_user: false }], { start: JSON.parse(JSON.stringify(snap)) }).world;
    assert.equal(fresh.npcs[0]?.name, 'Jimble Pebblesworth');
    assert.equal(fresh.locations[0]?.name, 'Market');
    assert.equal(fresh.scene?.zone, 'Safe');
    assert.doesNotThrow(() => replayWorld([], { start: 'junk' }));
    assert.deepEqual(replayWorld([], { start: { npcs: 'x' } }).world.npcs, []);
});

// ---------- debug report ----------

test('debug: secrets and long data are hidden', () => {
    const out = redactSettings({ apiKey: 'sk-123', nested: { token: 'abc', fine: 'ok' }, audio: `data:audio/mp3;base64,${'A'.repeat(500)}`, long: 'x'.repeat(400), list: Array.from({ length: 30 }, (_, i) => i) });
    assert.equal(out.apiKey, '[hidden]');
    assert.equal(out.nested.token, '[hidden]');
    assert.equal(out.nested.fine, 'ok');
    assert.match(out.audio, /^\[data, \d+ chars\]$/);
    assert.ok(out.long.length < 200);
    assert.equal(out.list.length, 13);
});

test('debug: the report has the parts and no story text', () => {
    const report = buildDebugReport({
        extVersion: '1.13.0', stVersion: 'SillyTavern 1.19.1', mainApi: 'openai', source: 'custom', model: 'm', preset: 'VOHAD v4', squash: true,
        chatLength: 12, hiddenCount: 2, check: [{ level: 'ok', text: 'Preset found.' }],
        engine: { usesEngine: true, combat: '', phases: ['story'], prompt: '[VOHAD]\nParty: Rowan 20/20' },
        world: { npcs: 1, locations: 2, news: 0, scene: true },
        messages: [{ index: 11, swipe: 0, length: 900, tags: ['<!-- VOHD_GOLD {"change":5} -->'], events: [{ text: 'Got 5 G.', detail: '' }], choices: 5 }],
        settings: { engine: { enabled: true }, key: 'secret' },
    });
    assert.match(report, /^```/);
    assert.match(report, /1\.13\.0/);
    assert.match(report, /Preset found/);
    assert.match(report, /Rules sent: story/);
    assert.match(report, /VOHD_GOLD/);
    assert.match(report, /5 story choices/);
    assert.match(report, /2 hidden/);
    assert.doesNotMatch(report, /"secret"/);
    assert.doesNotThrow(() => buildDebugReport());
    assert.doesNotThrow(() => buildDebugReport({ messages: 'x', check: 5, settings: null }));
});
