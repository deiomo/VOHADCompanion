import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSetup } from '../modules/setup/check.js';
import { undoRange } from '../modules/engine/undo.js';

const ENGINE_TAGS = { identifier: 'd1bdd006-fc0d-409d-9d84-6e9f940d9a8e', name: '⚙️ Engine Tags (Required) ⚙️', content: '' };
const SCENE = { identifier: '66213205-f9c3-42c9-8124-52a6ac14170a', name: '🌿 Scene Sheet (Safe/Dangerous Zones) 🌿' };
const ALIFE = { identifier: 'ca50a0b5-61fc-4807-b4ac-b2f41f5e7792', name: '❤️ A-Life World Tracker 🌿' };
const EXTRA = { identifier: 'vohd-rule-extra-sheets', name: '🌿 NPC, Location & News Sheets 🌿' };
const COMPANION = { identifier: 'vohd-rule-companion-trackers', name: '🛰️ World Trackers by VOHAD Companion (turn the 3 sheet prompts off)' };

const on = (prompt, enabled = true) => ({ ...prompt, enabled });
const settings = (over = {}) => ({
    enabled: true,
    modelSwitcher: { enabled: false, storyProfile: '', combatProfile: '' },
    engine: { enabled: true },
    world: { enabled: false, profile: '' },
    ...over,
});
const warnings = (result) => result.filter((r) => r.level === 'warn').map((r) => r.text);

test('a matching VOHAD V5 setup has no warnings', () => {
    const result = checkSetup({
        settings: settings({ world: { enabled: true, profile: '' } }),
        mainApi: 'openai',
        presetName: 'VOHAD V5',
        prompts: [on(ENGINE_TAGS), on(SCENE, false), on(ALIFE, false), on(EXTRA, false), on(COMPANION)],
    });
    assert.deepEqual(warnings(result), []);
    assert.ok(result.some((r) => /VOHAD V5 \(engine tags\)/.test(r.text)));
});

test('flags the engine and its tags prompt out of step, both ways', () => {
    const engineOff = checkSetup({ settings: settings({ engine: { enabled: false } }), mainApi: 'openai', prompts: [on(ENGINE_TAGS)] });
    assert.match(warnings(engineOff).join(), /combat engine is off/);
    const tagsOff = checkSetup({ settings: settings(), mainApi: 'openai', prompts: [on(ENGINE_TAGS, false)] });
    assert.match(warnings(tagsOff).join(), /prompt is off/);
});

test('the Basic preset is not mistaken for Fancy (it reuses the engine prompt id)', () => {
    const basicSheet = { identifier: ENGINE_TAGS.identifier, name: '❤️ PC Sheet & Party Tracker ❤️', content: 'HP: 20/20' };
    const result = checkSetup({
        settings: settings(),
        mainApi: 'openai',
        prompts: [on(basicSheet), on({ identifier: 'vohd-hdr-combat', name: 'COMBAT' })],
    });
    assert.match(warnings(result).join(), /Basic preset doesn't write engine tags/);
});

test('flags sheet prompts left on with world trackers, and the reverse', () => {
    const doubled = checkSetup({
        settings: settings({ world: { enabled: true, profile: '' } }),
        mainApi: 'openai',
        prompts: [on(ENGINE_TAGS), on(SCENE), on(ALIFE, false), on(EXTRA), on(COMPANION, false)],
    });
    const text = warnings(doubled).join('\n');
    assert.match(text, /Scene Sheet/);
    assert.match(text, /NPC, Location & News Sheets/);
    assert.doesNotMatch(text, /A-Life World Tracker/);
    assert.match(text, /World Trackers by VOHAD Companion/);

    const nothingRuns = checkSetup({ settings: settings(), mainApi: 'openai', prompts: [on(ENGINE_TAGS), on(COMPANION)] });
    assert.match(warnings(nothingRuns).join(), /world trackers are off/);
});

test('flags a text completion API, a non-VOHAD preset and missing profiles', () => {
    const result = checkSetup({
        settings: settings({
            modelSwitcher: { enabled: true, storyProfile: 'gone', combatProfile: 'Combat' },
            world: { enabled: true, profile: 'deleted-id' },
        }),
        mainApi: 'textgenerationwebui',
        prompts: [on({ identifier: 'main', name: 'Main Prompt' })],
        profiles: [{ id: 'c1', name: 'Combat' }],
    });
    const text = warnings(result).join('\n');
    assert.match(text, /Chat Completion/);
    assert.match(text, /doesn't look like a VOHAD preset/);
    assert.match(text, /tracker connection profile no longer exists/);
    assert.match(text, /no Story profile/);
    assert.doesNotMatch(text, /no Combat profile/);
});

test('stops early when the extension is off', () => {
    const result = checkSetup({ settings: settings({ enabled: false }), mainApi: 'openai', prompts: [] });
    assert.equal(result.length, 1);
    assert.equal(result[0].level, 'warn');
});

test('undo removes the replies back to and including your last message, never the greeting', () => {
    const user = { is_user: true };
    const ai = { is_user: false };
    assert.deepEqual(undoRange([ai, user, ai]), [2, 1]);
    assert.deepEqual(undoRange([ai, user, ai, user]), [3]);
    assert.deepEqual(undoRange([ai, user, ai, ai]), [3, 2, 1]);
    assert.deepEqual(undoRange([ai]), []);
    assert.deepEqual(undoRange([ai, ai]), []);
    assert.deepEqual(undoRange([]), []);
});

const OLD_DICE = { identifier: '389b7a92-6293-4a86-a0cf-a31f7a7c5fd8', name: 'FIGHT ANYWHERE (DEFAULT)', content: '**Random encounter roll**: {{roll 1d100}}\n* When a random encounter triggers…' };
const ENCOUNTERS = { identifier: 'vohd-rule-encounters', name: '⚔️ Encounters (frequency in VOHAD Companion)', content: 'Start one only when the engine block says RANDOM ENCOUNTER.' };
const DOL_OLD = { identifier: 'f76079c5-6547-4540-8bf3-6bb36b51d5e4', name: '🥵Horny Enemies/Degrees of Lewdity mode🥵 ', content: 'theme: {{random::a::b}}' };
const DOL_NEW = { ...DOL_OLD, content: 'Follow the theme the engine gives.' };

test('encounters: old dice prompts roll twice; the new rule must be on', () => {
    const doubled = checkSetup({ settings: settings(), mainApi: 'openai', prompts: [on(ENGINE_TAGS), on(OLD_DICE)] });
    assert.match(warnings(doubled).join(), /rolled twice/);
    const ruleOff = checkSetup({ settings: settings(), mainApi: 'openai', prompts: [on(ENGINE_TAGS), on(ENCOUNTERS, false)] });
    assert.match(warnings(ruleOff).join(), /"Encounters" prompt is off/);
    const good = checkSetup({ settings: settings(), mainApi: 'openai', prompts: [on(ENGINE_TAGS), on(ENCOUNTERS)] });
    assert.deepEqual(warnings(good), []);
    assert.ok(good.some((r) => /rolled by the engine/.test(r.text)));
    const off = checkSetup({ settings: settings({ engine: { enabled: true, encounters: { mode: 'off' } } }), mainApi: 'openai', prompts: [on(ENGINE_TAGS), on(OLD_DICE)] });
    assert.deepEqual(warnings(off), []);
});

test('DOL mode: needs no-game-over, NSFW battles, and not the old rerolling prompt', () => {
    const old = checkSetup({ settings: settings(), mainApi: 'openai', prompts: [on(ENGINE_TAGS), on(ENCOUNTERS), on(DOL_OLD)] });
    const text = warnings(old).join('\n');
    assert.match(text, /No game over on party wipe/);
    assert.match(text, /NSFW Battles are off/);
    assert.match(text, /changes mid-fight/);
    const ready = checkSetup({
        settings: settings({ engine: { enabled: true, noGameOver: true, encounters: { mode: 'anywhere' }, nsfw: { enabled: true } } }),
        mainApi: 'openai',
        prompts: [on(ENGINE_TAGS), on(ENCOUNTERS), on(DOL_NEW)],
    });
    assert.deepEqual(warnings(ready), []);
    assert.ok(ready.some((r) => /NSFW battles: themes/.test(r.text)));
});

test('NSFW battles on: the DOL prompt must be on and encounters too', () => {
    const promptOff = checkSetup({
        settings: settings({ engine: { enabled: true, noGameOver: true, encounters: { mode: 'off' }, nsfw: { enabled: true } } }),
        mainApi: 'openai',
        prompts: [on(ENGINE_TAGS), on(ENCOUNTERS), on(DOL_NEW, false)],
    });
    const text = warnings(promptOff).join('\n');
    assert.match(text, /DOL prompt is off/);
    assert.match(text, /random encounters, which are off/);
});

const fixesFor = (result, pattern) => result.find((r) => r.level === 'warn' && pattern.test(r.text))?.fixes ?? [];

test('problems come with fixes: prompt toggles and setting changes', () => {
    const tagsOff = checkSetup({ settings: settings(), mainApi: 'openai', prompts: [on(ENGINE_TAGS, false)] });
    assert.deepEqual(fixesFor(tagsOff, /prompt is off/), [{ label: 'Turn it on', prompts: { [ENGINE_TAGS.identifier]: true } }]);
    const engineOff = checkSetup({ settings: settings({ engine: { enabled: false } }), mainApi: 'openai', prompts: [on(ENGINE_TAGS)] });
    assert.deepEqual(fixesFor(engineOff, /combat engine is off/), [{ label: 'Turn the engine on', setting: 'engine.enabled', value: true }]);

    const sheets = checkSetup({
        settings: settings({ world: { enabled: true, profile: '' } }),
        mainApi: 'openai',
        prompts: [on(ENGINE_TAGS), on(SCENE), on(ALIFE), on(EXTRA, false), on(COMPANION, false)],
    });
    assert.deepEqual(fixesFor(sheets, /still asked to write/)[0].prompts, { [SCENE.identifier]: false, [ALIFE.identifier]: false });
    assert.deepEqual(fixesFor(sheets, /Turn on the preset's "World Trackers/)[0].prompts, { [COMPANION.identifier]: true });
});

test('a problem with two right answers offers both (and "Fix all" leaves it to you)', () => {
    const trackers = checkSetup({ settings: settings(), mainApi: 'openai', prompts: [on(ENGINE_TAGS), on(SCENE, false), on(ALIFE, false), on(EXTRA, false), on(COMPANION)] });
    const fixes = fixesFor(trackers, /world trackers are off/);
    assert.equal(fixes.length, 2);
    assert.deepEqual(fixes[0], { label: 'Turn world trackers on', setting: 'world.enabled', value: true });
    assert.deepEqual(fixes[1].prompts, { [COMPANION.identifier]: false, [SCENE.identifier]: true, [ALIFE.identifier]: true, [EXTRA.identifier]: true });

    const dol = checkSetup({ settings: settings({ engine: { enabled: true, noGameOver: true } }), mainApi: 'openai', prompts: [on(ENGINE_TAGS), on(ENCOUNTERS), on(DOL_NEW)] });
    assert.deepEqual(fixesFor(dol, /NSFW Battles are off/).map((f) => f.label), ['Turn NSFW battles on', 'Turn the prompt off']);
    // Problems you can only fix by hand have no button.
    const api = checkSetup({ settings: settings(), mainApi: 'textgenerationwebui', prompts: [on(ENGINE_TAGS)] });
    assert.deepEqual(fixesFor(api, /Chat Completion presets/), []);
});

test('this chat\'s own choices are checked, and fixed in the chat', () => {
    const ready = settings({ engine: { enabled: true, noGameOver: true, encounters: { mode: 'anywhere' }, nsfw: { enabled: true } } });
    const prompts = [on(ENGINE_TAGS), on(ENCOUNTERS), on(DOL_NEW)];
    assert.deepEqual(warnings(checkSetup({ settings: ready, mainApi: 'openai', prompts })), []);

    const nsfwOffHere = checkSetup({ settings: ready, mainApi: 'openai', prompts, chat: { nsfw: 'off' } });
    assert.match(warnings(nsfwOffHere).join(), /NSFW Battles are off \(this chat's choice\)/);
    assert.deepEqual(fixesFor(nsfwOffHere, /NSFW Battles are off/)[0], { label: 'Turn NSFW battles on for this chat', chat: 'nsfw', value: 'on' });

    const encountersOffHere = checkSetup({ settings: ready, mainApi: 'openai', prompts, chat: { encounters: 'off' } });
    assert.deepEqual(fixesFor(encountersOffHere, /random encounters, which are off/)[0], { label: 'Use the settings in this chat', chat: 'encounters', value: 'default' });

    const off = settings({ engine: { enabled: true, noGameOver: true, encounters: { mode: 'off' }, nsfw: { enabled: false } } });
    const onHere = checkSetup({ settings: off, mainApi: 'openai', prompts, chat: { encounters: 'chaos', nsfw: 'on' } });
    assert.deepEqual(warnings(onHere), [], 'the chat turns both on, so the DOL prompt is right');
});

test('notes an older Fancy preset that sends every battle rule', () => {
    const marked = { identifier: 'x1', name: 'Turn Cycle', content: '<!-- VOHAD rules: turn -->\nRules\n<!-- /VOHAD rules -->' };
    const infos = (result) => result.filter((r) => r.level === 'info').map((r) => r.text).join();
    const old = checkSetup({ settings: settings(), mainApi: 'openai', prompts: [on(ENGINE_TAGS)] });
    assert.match(infos(old), /sends every battle rule/);
    const fresh = checkSetup({ settings: settings(), mainApi: 'openai', prompts: [on(ENGINE_TAGS), on(marked)] });
    assert.doesNotMatch(infos(fresh), /sends every battle rule/);
    assert.ok(fresh.some((r) => /only when a reply needs them/.test(r.text)));
    const tier = { identifier: 'x2', name: 'LV', content: '<!-- VOHAD rules: lv1 -->\nTier.\n<!-- /VOHAD rules -->' };
    const latest = checkSetup({ settings: settings(), mainApi: 'openai', prompts: [on(ENGINE_TAGS), on(marked), on(tier)] });
    assert.ok(latest.some((r) => r.level === 'ok' && /Story, combat and LV rules/.test(r.text)));
    const optOut = checkSetup({ settings: settings({ engine: { enabled: true, trimRules: false } }), mainApi: 'openai', prompts: [on(ENGINE_TAGS)] });
    assert.doesNotMatch(infos(optOut), /sends every battle rule/);
});
