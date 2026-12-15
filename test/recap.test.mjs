import test from 'node:test';
import assert from 'node:assert/strict';
import { replayChat, recapLine } from '../modules/engine/core.js';
import { buildStatePrompt } from '../modules/engine/prompt.js';

const ai = (mes) => ({ mes, is_user: false });
const user = (mes) => ({ mes, is_user: true });
const tag = (name, data) => `<!-- VOHD_${name} ${JSON.stringify(data)} -->`;
const play = (chat) => replayChat(chat, { pcName: 'Rowan' });

function fight() {
    return [
        ai(tag('GIVE', { item: 'Fizzy Plum', qty: 1, heal: 8 })),
        ai(tag('ENCOUNTER', { enemies: [{ name: 'Moth', hp: 5 }, { name: 'Bug', hp: 5 }] })),
        user('FIGHT Moth'), ai(tag('FIGHT', { target: 'Moth', lethal: true, verdict: 'critical' }) + tag('ATTACK', { attacker: 'Bug', target: 'Rowan', name: 'Nibble' })),
        user('dodge'), ai(tag('DEFEND', { results: [{ target: 'Rowan', verdict: 'full' }] })),
        user('ITEM'), ai(tag('ITEM', { item: 'Fizzy Plum' }) + tag('ATTACK', { attacker: 'Bug', target: 'Rowan' })),
        user('dodge'), ai(tag('DEFEND', { results: [{ target: 'Rowan', verdict: 'clean' }] })),
        user('FIGHT Bug'), ai(tag('FIGHT', { target: 'Bug', verdict: 'critical' })),
    ];
}

test('a won fight ends with a recap of what happened', () => {
    const chat = fight();
    const { state, events } = play(chat);
    const recap = state.aftermath.recap;
    assert.equal(state.combat, null);
    assert.equal(recap.outcome, 'victory');
    assert.equal(recap.rounds, 3);
    assert.ok(recap.dealt >= 12, `dealt ${recap.dealt}`);
    assert.ok(recap.taken >= 1, `taken ${recap.taken}`);
    assert.equal(recap.healed, Math.min(8, recap.taken));
    assert.equal(recap.items, 1);
    assert.equal(recap.downs, 0);
    assert.deepEqual(recap.killed, ['Moth']);
    assert.deepEqual(recap.defeated, ['Bug']);
    assert.deepEqual(recap.spared, []);
    assert.equal(state.aftermath.at, chat.length - 1);

    const line = events.get(chat.length - 1).find((e) => e.kind === 'recap');
    assert.ok(line, 'the recap is under the last reply');
    assert.equal(line.playerOnly, true);
    assert.match(line.text, /^Recap: 3 rounds · \d+ damage dealt · \d+ taken · \d+ HP healed · 1 item used · defeated Bug · killed Moth\.$/);
});

test('the recap is for the player only: the AI is not told about it', () => {
    const { state } = play(fight());
    const prompt = buildStatePrompt(state);
    assert.match(prompt, /YOU WON/);
    assert.doesNotMatch(prompt, /Recap/);
});

test('reset battles have no recap; truces and defeats do', () => {
    const start = [ai(tag('ENCOUNTER', { enemies: [{ name: 'Slime', hp: 40 }] }))];
    const reset = play([...start, { mes: 'x', is_user: false, extra: { vohad_fixes: [{ op: 'end' }] } }]).state;
    assert.equal(reset.aftermath, null);
    const truce = play([...start, user('talk'), ai(tag('END', { outcome: 'truce' }))]).state;
    assert.equal(truce.aftermath.recap.outcome, 'truce');
    assert.equal(truce.aftermath.recap.rounds, 1);
    assert.equal(recapLine(truce.aftermath.recap), '1 round · 0 damage dealt · 0 taken');
});

test('the recap goes away with the next reply, and the next fight starts from zero', () => {
    const chat = fight();
    chat.push(user('look around'), ai('The field is quiet.'));
    assert.equal(play(chat).state.aftermath, null);
    chat.push(user('go on'), ai(tag('ENCOUNTER', { enemies: [{ name: 'Slime', hp: 40 }] })));
    assert.deepEqual(play(chat).state.combat.stats, { dealt: 0, taken: 0, healed: 0, items: 0, downs: 0 });
});

test('spared foes and downed members are counted', () => {
    const chat = [
        ai(tag('JOIN', { name: 'Ari', maxHp: 8 }) + tag('HP', { target: 'Ari', amount: -7 })),
        ai(tag('ENCOUNTER', { enemies: [{ name: 'Pup', hp: 30 }] })),
        user('x'), ai(tag('SKIP', { actor: 'Rowan' }) + tag('SKIP', { actor: 'Ari' }) + tag('ATTACK', { attacker: 'Pup', target: 'Ari' })),
        user('x'), ai(tag('DEFEND', { results: [{ target: 'Ari', verdict: 'full' }] })),
        user('x'), { mes: 'x', is_user: false, extra: { vohad_fixes: [{ op: 'mercy', target: 'Pup', value: 100 }] } },
        user('spare'), ai(tag('SPARE', { target: 'Pup' })),
    ];
    const { state } = play(chat);
    const recap = state.aftermath?.recap;
    assert.ok(recap, JSON.stringify(state.combat));
    assert.deepEqual(recap.spared, ['Pup']);
    assert.equal(recap.downs, 1);
    assert.match(recapLine(recap), /downed 1× · spared Pup/);
});
