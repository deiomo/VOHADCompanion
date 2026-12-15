import test from 'node:test';
import assert from 'node:assert/strict';
import { replayChat } from '../modules/engine/core.js';
import { buildStatePrompt } from '../modules/engine/prompt.js';
import { ENCOUNTER_DEFAULTS, NSFW_DEFAULTS, chatChoices, chatEncounterSettings, encounterLine, nsfwThemeList, parseWeightedList, pickWeighted, resolveEncounterRules, rollEncounter } from '../modules/engine/encounters.js';
import { NSFW_THEMES, VANILLA_THEME } from '../modules/engine/nsfwThemes.js';
import { makeRng } from '../modules/engine/core.js';

const tag = (name, data) => `<!-- VOHD_${name} ${JSON.stringify(data)} -->`;
const ai = (mes) => ({ mes, is_user: false });
const user = (mes, send_date = mes) => ({ mes, is_user: true, send_date });
const always = (extra = {}) => resolveEncounterRules({ mode: 'custom', chance: 100, anywhere: true, cooldown: 0, ...extra });
const never = () => resolveEncounterRules({ mode: 'custom', chance: 0, anywhere: true, cooldown: 0 });
const play = (chat, encounters) => replayChat(chat, { pcName: 'Rowan', encounters });
const encounterTag = tag('ENCOUNTER', { class: 'NORMAL BATTLE', enemies: [{ name: 'Glep' }] });
const endTag = tag('END', { outcome: 'truce' });

test('weighted lists: weights, comments and blank lines', () => {
    const list = parseWeightedList('Duel x3\n\n# comment\nPrank war\nVanilla / whatever fits ×10');
    assert.deepEqual(list, [{ text: 'Duel', weight: 3 }, { text: 'Prank war', weight: 1 }, { text: 'Vanilla / whatever fits', weight: 10 }]);
    const rng = makeRng(1);
    const counts = {};
    for (let i = 0; i < 4000; i++) {
        const picked = pickWeighted(list, rng);
        counts[picked] = (counts[picked] ?? 0) + 1;
    }
    assert.ok(counts['Vanilla / whatever fits'] > counts.Duel && counts.Duel > counts['Prank war']);
});

test('modes match the old preset prompts, and off is off', () => {
    assert.equal(resolveEncounterRules({ mode: 'off' }), null);
    const { chance, anywhere, cooldown, interrupt } = resolveEncounterRules({ mode: 'normal' });
    assert.deepEqual({ chance, anywhere, cooldown, interrupt }, { chance: 30, anywhere: false, cooldown: 2, interrupt: false });
    assert.equal(resolveEncounterRules({ mode: 'chaos' }).chance, 50);
    assert.equal(resolveEncounterRules({}).anywhere, true); // default: fight anywhere
    assert.equal(resolveEncounterRules({ mode: 'custom', chance: 250 }).chance, 100);
});

test('a 30% roll hits about 30% of the time', () => {
    const rules = resolveEncounterRules({ mode: 'anywhere' });
    const rng = makeRng(7);
    let hits = 0;
    for (let i = 0; i < 5000; i++) if (rollEncounter(rules, rng).hit) hits++;
    assert.ok(hits > 1350 && hits < 1650, `hits ${hits}`);
});

test('a hit is waiting after your message and the AI is told; a miss tells it nothing', () => {
    const hit = play([ai('Hello.'), user('We walk.')], always({ themes: 'Duel', pickGender: true }));
    const pending = hit.state.encounter.pending;
    assert.ok(pending);
    assert.equal(pending.theme, 'Duel');
    assert.match(pending.gender, /^(male|female)$/);
    const prompt = buildStatePrompt(hit.state, { encounter: { zone: null } });
    assert.match(prompt, /RANDOM ENCOUNTER: start a NORMAL BATTLE in this reply with (1 enemy|2 enemies|3 enemies|a horde)/);
    assert.match(prompt, /theme is "Duel"/);
    // Without the encounter option (refreshes, impersonate) nothing is said.
    assert.doesNotMatch(buildStatePrompt(hit.state), /RANDOM ENCOUNTER/);

    const miss = play([ai('Hello.'), user('We walk.')], never());
    assert.equal(miss.state.encounter.pending, null);
    assert.doesNotMatch(buildStatePrompt(miss.state, { encounter: { zone: null } }), /RANDOM ENCOUNTER/);
});

test('the fight that starts takes the theme and keeps it in every combat block', () => {
    const { state } = play([ai('Hello.'), user('We walk.'), ai(`Glep leaps out! ${encounterTag}`)], always({ themes: 'Duel' }));
    assert.equal(state.combat.theme, 'Duel');
    assert.equal(state.combat.random, true);
    assert.equal(state.encounter.pending, null);
    assert.match(buildStatePrompt(state), /Encounter theme: Duel \(keep it until the fight ends\)/);
});

test('no rolls during a fight, and a rest after it', () => {
    const rules = always({ cooldown: 2 });
    const chat = [ai('Hello.'), user('a'), ai(`Fight! ${encounterTag}`), user('b'), ai(`Truce. ${endTag}`), user('c')];
    let r = play(chat, rules);
    assert.equal(r.state.combat, null);
    assert.equal(r.state.encounter.pending, null, 'no roll right after the fight');
    chat.push(ai('Calm.'), user('d'));
    r = play(chat, rules);
    assert.equal(r.state.encounter.pending, null, 'one calm reply is not enough');
    chat.push(ai('Calmer.'), user('e'));
    r = play(chat, rules);
    assert.ok(r.state.encounter.pending, 'rolls again after two calm replies');
    // During the fight (message "b"), nothing was rolled.
    const mid = play(chat.slice(0, 4), rules);
    assert.equal(mid.state.encounter.pending, null);
});

test('a held encounter is asked again once, then dropped', () => {
    const rules = always();
    const chat = [ai('Hello.'), user('a')];
    const first = play(chat, rules).state.encounter.pending;
    chat.push(ai('A tearful goodbye.'), user('b'));
    const held = play(chat, rules).state.encounter.pending;
    assert.equal(held.at, first.at, 'same encounter, not a new roll');
    assert.equal(held.waited, 1);
    const anywhereLine = encounterLine(held, null);
    assert.match(anywhereLine, /interrupt/);
    assert.match(encounterLine({ ...held, interrupt: false }, null), /already held/);
    chat.push(ai('Still talking.'));
    assert.equal(play(chat, rules).state.encounter.pending, null);
});

test('swipes keep the roll; a resent message rolls again', () => {
    const rules = resolveEncounterRules({ mode: 'custom', chance: 50, anywhere: true, cooldown: 0 });
    const results = new Set();
    for (let i = 0; i < 40; i++) {
        const chat = [ai('Hello.'), user('We walk.', `date-${i}`)];
        results.add(Boolean(play(chat, rules).state.encounter.pending));
        // Same message, a different reply (a swipe): same result.
        const again = play([...chat, ai('One version.')], rules).state.encounter.pending;
        const swiped = play([...chat, ai('Another version.')], rules).state.encounter.pending;
        assert.deepEqual(again, swiped);
    }
    assert.equal(results.size, 2, 'different send dates give different rolls');
});

test('dangerous-places-only: skipped when safe, asked to judge when unknown', () => {
    const pending = { foes: '1 enemy', anywhere: false, interrupt: false, waited: 0 };
    assert.equal(encounterLine(pending, 'Safe'), '');
    assert.match(encounterLine(pending, null), /Only if the PC is somewhere dangerous/);
    assert.doesNotMatch(encounterLine(pending, 'Dangerous'), /Only if/);
    assert.match(encounterLine({ ...pending, anywhere: true }, 'Safe'), /RANDOM ENCOUNTER/);
});

test('encounters off: no state change and old chats replay the same', () => {
    const chat = [ai('Hello.'), user('a'), ai(`Fight! ${encounterTag}`)];
    const off = play(chat, null);
    assert.equal(off.state.encounter.pending, null);
    assert.equal(off.state.combat.theme, undefined);
});

test('NSFW battles: built-in themes minus the unticked, plus your own; replaces the general list', () => {
    assert.equal(NSFW_THEMES.length, 44);
    assert.equal(NSFW_THEMES.find((t) => t.text === VANILLA_THEME).weight, 28);
    const list = nsfwThemeList({ off: ['foot fetish / foot worship', VANILLA_THEME], mine: 'Tickle fight x2' });
    assert.equal(list.length, 43);
    assert.ok(!list.some((t) => t.text === VANILLA_THEME));
    assert.deepEqual(list.at(-1), { text: 'Tickle fight', weight: 2 });
    const rules = resolveEncounterRules({ mode: 'anywhere', themes: 'General theme', pickGender: false }, { enabled: true, female: 50, off: [], mine: '' });
    assert.equal(rules.pickGender, true);
    assert.ok(!rules.themes.some((t) => t.text === 'General theme'));
    const off = resolveEncounterRules({ mode: 'anywhere', themes: 'General theme' }, { enabled: false });
    assert.deepEqual(off.themes, [{ text: 'General theme', weight: 1 }]);
});

test('NSFW battles: the male/female mix follows the slider', () => {
    const count = (female) => {
        const rules = { ...resolveEncounterRules({ mode: 'custom', chance: 100, anywhere: true, cooldown: 0 }, { enabled: true, female }) };
        const rng = makeRng(11);
        let women = 0;
        for (let i = 0; i < 2000; i++) if (rollEncounter(rules, rng).gender === 'female') women++;
        return women / 2000;
    };
    assert.equal(count(0), 0);
    assert.equal(count(100), 1);
    const mixed = count(70);
    assert.ok(mixed > 0.66 && mixed < 0.74, `share ${mixed}`);
});

test('a roll saved on the message wins over the current settings', () => {
    const saved = { roll: 4, hit: true, foes: '2 enemies', gender: 'female', theme: 'Saved theme', anywhere: true, interrupt: true };
    const chat = [ai('Hello.'), { mes: 'We walk.', is_user: true, send_date: 'x', extra: { vohad_encounter: saved } }];
    const rules = resolveEncounterRules({ mode: 'custom', chance: 0, anywhere: false, cooldown: 0, themes: 'Other' });
    const { state } = play(chat, rules);
    assert.equal(state.encounter.pending.theme, 'Saved theme');
    assert.equal(state.encounter.pending.anywhere, true);
    assert.equal(state.encounter.lastRoll.stored, true);
    // a saved miss stays a miss even at 100%
    chat[1].extra.vohad_encounter = { roll: 90, hit: false };
    assert.equal(play(chat, always()).state.encounter.pending, null);
    // without one, lastRoll says what to save
    delete chat[1].extra;
    const fresh = play(chat, always({ themes: 'Fresh' })).state.encounter.lastRoll;
    assert.equal(fresh.at, 1);
    assert.equal(fresh.stored, false);
    assert.equal(fresh.result.theme, 'Fresh');
});

test('per-chat choices win over the settings; unknown values mean "use the settings"', () => {
    const settings = { ...ENCOUNTER_DEFAULTS, mode: 'normal', themes: 'Ghosts' };
    const nsfw = { ...NSFW_DEFAULTS, enabled: false, female: 80 };
    const same = chatEncounterSettings(settings, nsfw, null);
    assert.equal(same.overridden, false);
    assert.equal(same.encounters.mode, 'normal');

    const chaos = chatEncounterSettings(settings, nsfw, { encounters: 'chaos', nsfw: 'on' });
    assert.equal(chaos.overridden, true);
    assert.equal(chaos.encounters.mode, 'chaos');
    assert.equal(chaos.encounters.themes, 'Ghosts', 'everything else is kept');
    assert.equal(chaos.nsfw.enabled, true);
    assert.equal(chaos.nsfw.female, 80);
    assert.equal(resolveEncounterRules(chaos.encounters, chaos.nsfw).chance, 50);

    assert.equal(resolveEncounterRules(chatEncounterSettings(settings, nsfw, { encounters: 'off' }).encounters), null);
    assert.deepEqual(chatChoices({ encounters: 'sometimes', nsfw: true }), { encounters: 'default', nsfw: 'default' });
    assert.equal(settings.mode, 'normal', 'the settings themselves are not changed');
});
