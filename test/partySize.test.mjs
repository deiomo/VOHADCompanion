import assert from 'node:assert/strict';
import test from 'node:test';
import { replayChat, rememberPartyLimit, snapshotState, waitingMembers } from '../modules/engine/core.js';
import { buildStatePrompt } from '../modules/engine/prompt.js';
import { DEFAULT_PARTY_SIZE, MAX_PARTY_SIZE, normalizePartySize } from '../modules/engine/rules.js';

const ai = (tag, payload) => ({ is_user: false, mes: `<!-- VOHD_${tag} ${JSON.stringify(payload)} -->` });
const join = (name) => ai('JOIN', { name, maxHp: 18 });
const names = (state) => state.party.map((member) => member.name);
const live = (chat, maxPartySize, options = {}) => replayChat(chat, {
    maxPartySize, legacyPartySize: DEFAULT_PARTY_SIZE, ...options,
});
const generated = (message, limit, type) => {
    rememberPartyLimit(message, limit, type);
    return message;
};

test('party sizes are bounded integers, with the original four as the default', () => {
    assert.equal(normalizePartySize(undefined), 4);
    assert.equal(normalizePartySize(''), 4);
    assert.equal(normalizePartySize('invalid'), 4);
    assert.equal(normalizePartySize(0), 1);
    assert.equal(normalizePartySize(100), MAX_PARTY_SIZE);
    assert.equal(normalizePartySize('7'), 7);
    const chat = Array.from({ length: 15 }, (_, i) => join(`Ally ${i + 1}`));
    assert.equal(replayChat(chat).state.party.length, 4);
    assert.equal(replayChat(chat, { maxPartySize: 1 }).state.party.length, 1);
    assert.equal(replayChat(chat, { maxPartySize: 7 }).state.party.length, 7);
    assert.equal(replayChat(chat, { maxPartySize: 99 }).state.party.length, MAX_PARTY_SIZE);
});

test('raising the cap does not resurrect rejected old joins; lowering it keeps past recruits', () => {
    const chat = ['A', 'B', 'C', 'Previously refused'].map(join);
    assert.deepEqual(names(live(chat, 6).state), ['You', 'A', 'B', 'C']);
    chat.push(generated(join('D'), 6), generated(join('E'), 6), generated(join('Refused at six'), 6));
    assert.deepEqual(names(live(chat, 6).state), ['You', 'A', 'B', 'C', 'D', 'E']);
    chat.push(generated(join('Refused at three'), 3));
    assert.deepEqual(names(live(chat, 3).state), ['You', 'A', 'B', 'C', 'D', 'E']);
    assert.match(buildStatePrompt(live(chat, 3).state), /Party size: 6\/3 total.*No new recruits/);
    chat.push(...['A', 'B', 'C', 'D'].map((name) => ai('LEAVE', { name })), generated(join('New'), 3));
    assert.deepEqual(names(live(chat, 3).state), ['You', 'E', 'New']);
});

test('manual joins use their saved cap on older messages and support a solo party', () => {
    const chat = ['A', 'B', 'C'].map(join);
    chat[2].extra = { vohad_fixes: [
        { op: 'join', name: 'Manual D', partyLimit: 5 },
        { op: 'join', name: 'Manual E', partyLimit: 5 },
    ] };
    assert.deepEqual(names(live(chat, 1).state), ['You', 'A', 'B', 'C', 'Manual D']);
    const solo = [{ is_user: true, mes: 'Recruit someone', extra: { vohad_fixes: [{ op: 'join', name: 'No', partyLimit: 1 }] } }];
    assert.deepEqual(names(live(solo, 1).state), ['You']);
});

test('carryover preserves the whole party even when its new recruitment cap is lower', () => {
    const chat = ['A', 'B', 'C', 'D', 'E'].map((name) => generated(join(name), 6));
    const carry = snapshotState(live(chat, 6).state);
    const carried = live([generated(join('Too many'), 2)], 2, { carry }).state;
    assert.deepEqual(names(carried), ['You', 'A', 'B', 'C', 'D', 'E']);
    assert.equal(carried.maxPartySize, 2);
});

test('a larger party enters combat with all members in turn order', () => {
    const chat = ['A', 'B', 'C', 'D', 'E'].map((name) => generated(join(name), 6));
    chat.push(ai('ENCOUNTER', { class: 'NORMAL BATTLE', enemies: [{ name: 'Test enemy' }] }));
    const { state } = live(chat, 6);
    assert.deepEqual(waitingMembers(state).map((m) => m.name), ['You', 'A', 'B', 'C', 'D', 'E']);
    assert.match(buildStatePrompt(state), /Party size: 6\/6 total.*overrides any fixed party-size limit/);
});

test('swipe-specific limits survive switching and continuation; cache tracks metadata', () => {
    const message = join('D');
    message.swipe_id = 0;
    message.swipe_info = [{ extra: { another: 'keep' } }, { extra: {} }];
    rememberPartyLimit(message, 6);
    assert.equal(message.swipe_info[0].extra.vohad_party_limit, 6);
    assert.equal(message.swipe_info[0].extra.another, 'keep');
    rememberPartyLimit(message, 2, 'continue');
    assert.equal(message.extra.vohad_party_limit, 6);
    message.swipe_id = 1;
    message.extra = { ...message.swipe_info[1].extra };
    rememberPartyLimit(message, 4, 'swipe');
    const chat = [...['A', 'B', 'C'].map(join), message];
    const cache = {};
    assert.equal(live(chat, 6, { cache }).state.party.length, 4);
    message.swipe_id = 0;
    message.extra = { ...message.swipe_info[0].extra };
    assert.equal(live(chat, 6, { cache }).state.party.length, 5);
});
