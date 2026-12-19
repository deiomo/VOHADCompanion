import test from 'node:test';
import assert from 'node:assert/strict';
import { replayChat, wildAttack, canAttack } from '../modules/engine/core.js';
import { buildStatePrompt } from '../modules/engine/prompt.js';
import { gateMessages, gateText, rulePhases } from '../modules/engine/ruleGate.js';
import { resolveEncounterRules } from '../modules/engine/encounters.js';

const ai = (mes) => ({ mes, is_user: false });
const user = (mes) => ({ mes, is_user: true });
const tag = (name, data) => `<!-- VOHD_${name} ${JSON.stringify(data)} -->`;
const play = (chat, opts = {}) => replayChat(chat, { pcName: 'Rowan', ...opts });
const start = (enemies = [{ name: 'Moss', hp: 40 }]) => ai(tag('ENCOUNTER', { class: 'NORMAL BATTLE', enemies }));

// ---------- defense log ----------

function defendRound(chat, move, verdict = 'clean') {
    chat.push(user('FIGHT'), ai(tag('SKIP', { actor: 'Rowan' }) + tag('ATTACK', { attacker: 'Moss', target: 'Rowan', name: 'Spores' })));
    chat.push(user(move), ai(tag('DEFEND', { results: [{ target: 'Rowan', verdict, move }] })));
}

test('defense moves are remembered and shown when attacks are written and judged', () => {
    const chat = [start()];
    defendRound(chat, 'rolled behind the crates');
    defendRound(chat, 'rolled behind the crates', 'glancing');
    // Round 3: the last (only) party turn asks for attacks, so the block shows the habits.
    const { state } = play(chat);
    assert.equal(state.combat.round, 3);
    assert.deepEqual(state.combat.defenses.map((d) => [d.round, d.move, d.verdict]), [
        [1, 'rolled behind the crates', 'clean'],
        [2, 'rolled behind the crates', 'glancing'],
    ]);
    const prompt = buildStatePrompt(state);
    assert.match(prompt, /Recent defenses: Rowan: rolled behind the crates \(round 1, clean\); rolled behind the crates \(round 2, glancing\)/);
    // Defense phase: the job asks for "move" and points at the log.
    chat.push(user('FIGHT'), ai(tag('SKIP', { actor: 'Rowan' }) + tag('ATTACK', { attacker: 'Moss', target: 'Rowan', name: 'Spores' })));
    const defense = buildStatePrompt(play(chat).state);
    assert.match(defense, /"move"/);
    assert.match(defense, /repeats a habit in Recent defenses, judge it more strictly/);
});

test('no log line before anyone has defended, and none mid-round', () => {
    const chat = [start(), ai(tag('JOIN', { name: 'Ari' }))];
    const prompt = buildStatePrompt(play(chat).state);
    assert.doesNotMatch(prompt, /Recent defenses/);
    assert.doesNotMatch(prompt, /repeats a habit/);
});

test('a defense without "move" still works and logs nothing', () => {
    const chat = [start()];
    chat.push(user('FIGHT'), ai(tag('SKIP', { actor: 'Rowan' }) + tag('ATTACK', { attacker: 'Moss', target: 'Rowan' })));
    chat.push(user('dodge'), ai(tag('DEFEND', { results: [{ target: 'Rowan', verdict: 'clean' }] })));
    const { state } = play(chat);
    assert.equal(state.combat.round, 2);
    assert.deepEqual(state.combat.defenses, []);
});

// ---------- CONFUSED ----------

/** Plays rounds where Moss is kept CONFUSED until each kind of wild swing has been seen. */
test('CONFUSED enemies sometimes swing wildly; the AI is told ahead and the engine applies it', () => {
    const seen = new Set();
    for (let round = 1; round <= 40 && seen.size < 4; round++) {
        const chat = [start([{ name: 'Moss', hp: 40 }, { name: 'Pup', hp: 40 }])];
        for (let r = 1; r < round; r++) {
            chat.push(user('x'), ai(tag('SKIP', { actor: 'Rowan' }) + tag('ATTACK', { attacker: 'Moss', target: 'Rowan' }) + tag('ATTACK', { attacker: 'Pup', target: 'Rowan' })));
            chat.push(user('y'), ai(tag('DEFEND', { results: [{ target: 'Rowan', verdict: 'clean' }] })));
        }
        chat.push(user('confuse it'), ai(tag('STATUS', { target: 'Moss', status: 'CONFUSED', turns: 1 })));
        const before = play(chat).state;
        if (!before.combat || before.combat.phase !== 'player') continue;
        const wild = wildAttack(before, before.combat.enemies[0]);
        seen.add(wild.kind);
        const prompt = buildStatePrompt(before);
        if (wild.kind === 'normal') {
            assert.ok(canAttack(before, before.combat.enemies[0]));
            assert.doesNotMatch(prompt, /attack goes wild/);
            continue;
        }
        assert.match(prompt, /Moss is CONFUSED: its attack goes wild/);
        assert.doesNotMatch(prompt, /Attacking now: [^.]*Moss/);
        // The AI writes Pup's attack only; Moss's wild swing is applied by the engine.
        chat.push(user('z'), ai(tag('SKIP', { actor: 'Rowan' }) + tag('ATTACK', { attacker: 'Pup', target: 'Rowan' })));
        const { state, events } = play(chat);
        const text = events.get(chat.length - 1).map((e) => e.text).join(' ');
        assert.match(text, /Moss is CONFUSED and (attacks wildly|hits)/);
        assert.equal(state.combat.phase, 'defense');
        assert.equal(state.combat.attacks.length, 1);
        for (const enemy of state.combat.enemies) assert.ok(enemy.hp >= 1);
        // Writing the attack anyway is refused.
        const again = [...chat.slice(0, -1), ai(tag('SKIP', { actor: 'Rowan' }) + tag('ATTACK', { attacker: 'Moss', target: 'Rowan' }) + tag('ATTACK', { attacker: 'Pup', target: 'Rowan' }))];
        const replay = play(again);
        assert.equal(replay.state.combat.attacks.length, 1);
    }
    assert.ok(seen.has('normal') && seen.size >= 3, [...seen].join(','));
});

test('when the only enemy swings wildly, the round moves on (no soft-lock)', () => {
    let checked = 0;
    for (let n = 0; n < 60 && checked < 3; n++) {
        const chat = [start([{ name: `Moss${n}`, hp: 40 }])];
        chat.push(user('confuse'), ai(tag('STATUS', { target: `Moss${n}`, status: 'CONFUSED', turns: 1 })));
        const s = play(chat).state;
        if (wildAttack(s, s.combat.enemies[0]).kind === 'normal') continue;
        chat.push(user('skip'), ai(tag('SKIP', { actor: 'Rowan' })));
        const { state } = play(chat);
        assert.equal(state.combat.round, 2);
        assert.equal(state.combat.phase, 'player');
        checked++;
    }
    assert.ok(checked > 0);
});

// ---------- random encounter class ----------

test('a BOSS fight that starts while an encounter is waiting is not the random encounter', () => {
    const rules = resolveEncounterRules({ mode: 'custom', chance: 100, anywhere: true, cooldown: 0, themes: 'Duel', pickGender: false });
    const boss = play([user('I attack the Dark King'), ai(tag('ENCOUNTER', { class: 'BOSS', enemies: ['Dark King'] }))], { encounters: rules }).state;
    assert.equal(boss.combat.theme ?? null, null);
    assert.ok(!boss.combat.random);
    assert.equal(boss.encounter.pending, null);
    const normal = play([user('walk'), ai(tag('ENCOUNTER', { class: 'NORMAL BATTLE', enemies: ['Slime'] }))], { encounters: rules }).state;
    assert.equal(normal.combat.theme, 'Duel');
    assert.equal(normal.combat.random, true);
});

// ---------- rule gate ----------

const block = (phases, text) => `<!-- VOHAD rules: ${phases} -->\n${text}\n<!-- /VOHAD rules -->`;

test('rule phases follow the fight', () => {
    const story = play([ai('hi')]).state;
    assert.deepEqual([...rulePhases(story)], ['lv1', 'story']);
    const chat = [start(), ai(tag('JOIN', { name: 'Ari' }))];
    assert.deepEqual([...rulePhases(play(chat).state)].sort(), ['action', 'combat', 'lv1', 'turn']);
    assert.deepEqual([...rulePhases(play(chat).state, '[Rowan + Ari] TEAM ACT → Moss: hug')].sort(), ['action', 'attack', 'combat', 'lv1', 'turn']);
    chat.push(user('a'), ai(tag('SKIP', { actor: 'Rowan' })));
    assert.deepEqual([...rulePhases(play(chat).state)].sort(), ['action', 'attack', 'combat', 'lv1', 'turn']);
    chat.push(user('b'), ai(tag('SKIP', { actor: 'Ari' })));
    assert.deepEqual([...rulePhases(play(chat).state)].sort(), ['attack', 'combat', 'lv1']);
    chat.push(user('c'), ai(tag('ATTACK', { attacker: 'Moss', target: 'Rowan' })));
    assert.deepEqual([...rulePhases(play(chat).state)].sort(), ['combat', 'defense', 'lv1', 'turn']);
    const climax = play([ai(tag('ENCOUNTER', { class: 'CLIMAX BATTLE', enemies: ['Rival'] }))]).state;
    assert.ok(rulePhases(climax).has('climax'));
    const won = play([start([{ name: 'Bug', hp: 1 }]), user('hit'), ai(tag('FIGHT', { actor: 'Rowan', target: 'Bug', verdict: 'hit' }))]).state;
    assert.deepEqual([...rulePhases(won)].sort(), ['aftermath', 'lv1', 'story']);
});

test('gating keeps matching blocks, drops the rest and leaves unmarked text alone', () => {
    const text = ['Always.', block('turn', 'Turn rules.'), block('defense, attack', 'Defense rules.'), 'Also always.'].join('\n');
    assert.equal(gateText(text, new Set(['story'])), 'Always.\nAlso always.');
    assert.equal(gateText(text, new Set(['combat', 'turn'])), 'Always.\nTurn rules.\nAlso always.');
    assert.equal(gateText(text, null), 'Always.\nTurn rules.\nDefense rules.\nAlso always.');
    // Unknown phase names (typos) never hide rules; a missing end marker leaves the text in, minus the marker.
    assert.equal(gateText(block('turnn', 'Kept.'), new Set(['story'])), 'Kept.');
    assert.equal(gateText('<!-- VOHAD rules: turn -->\nNo end marker.', new Set(['story'])), 'No end marker.');
});

test('gating whole messages drops emptied system messages, works on squashed ones', () => {
    const messages = [
        { role: 'system', content: 'Main.' },
        { role: 'system', content: block('defense', 'Defense rules.') },
        { role: 'system', content: `Tags.\n${block('turn', 'Turn rules.')}\n${block('climax', 'Climax.')}` },
        { role: 'user', content: 'I attack!' },
        { role: 'user', content: [{ type: 'text', text: block('turn', 'In parts.') }, { type: 'image_url' }] },
    ];
    const removed = gateMessages(messages, new Set(['combat', 'turn']));
    assert.ok(removed > 0);
    assert.deepEqual(messages.map((m) => m.role), ['system', 'system', 'user', 'user']);
    assert.equal(messages[1].content, 'Tags.\nTurn rules.\n');
    assert.equal(messages[3].content[0].text, 'In parts.');
});

test('defense retains item and next-round menu formats without requesting a party action', () => {
    const text = [
        block('story', 'Choose a story action.'),
        block('story, turn', 'Options.'),
        block('turn', 'Items.'),
        block('action', 'Resolve a party action.'),
        block('attack', 'Describe incoming attacks.'),
        block('attack, defense', 'Read habits.'),
        block('defense', 'Judge defenses.'),
    ].join('\n');
    const chat = [start()];
    const filtered = () => gateText(text, rulePhases(play(chat).state)).trim().split('\n');
    assert.deepEqual(filtered(), ['Options.', 'Items.', 'Resolve a party action.', 'Describe incoming attacks.', 'Read habits.']);
    chat.push(ai(tag('SKIP', { actor: 'Rowan' }) + tag('ATTACK', { attacker: 'Moss', target: 'Rowan' })));
    assert.deepEqual(filtered(), ['Options.', 'Items.', 'Read habits.', 'Judge defenses.']);
    chat.push(ai('<!-- game_over -->'));
    const { state } = play(chat);
    assert.ok(state.gameOver);
    assert.match(buildStatePrompt(state), /GAME OVER/);
    assert.equal(gateText(text, rulePhases(state)).trim(), '');
});

test('a block whose end marker was deleted does not swallow the next block', () => {
    const text = '<!-- VOHAD rules: climax -->\nNo end.\n<!-- VOHAD rules: turn -->\nTurn rules.\n<!-- /VOHAD rules -->';
    assert.equal(gateText(text, new Set(['combat', 'turn'])), 'No end.\nTurn rules.');
    assert.equal(gateText(text, new Set(['story'])), 'No end.\n');
});

test('an attack written for an afraid or wildly confused enemy counts for one that can attack', () => {
    const base = [ai(tag('ENCOUNTER', { enemies: [{ name: 'Rock', hp: 30 }, { name: 'Moss', hp: 30 }] })), user('x'),
        ai(tag('STATUS', { target: 'Rock', status: 'FEAR', turns: 1 }))];
    const chat = [...base, user('s'), ai(tag('SKIP', { actor: 'Rowan' }) + tag('ATTACK', { attacker: 'Rock', target: 'Rowan' }))];
    const { state, events } = play(chat);
    assert.equal(state.combat.phase, 'defense');
    assert.deepEqual(state.combat.attacks.map((a) => a.attacker), ['Moss']);
    assert.ok(events.get(4).some((e) => /Rock is too afraid to attack; the attack was counted as Moss's/.test(e.text)));
    // Moss's own attack in the same reply replaces the stand-in (no double hit).
    const both = play([...base, user('s'), ai(tag('SKIP', { actor: 'Rowan' }) + tag('ATTACK', { attacker: 'Rock', target: 'Rowan' }) + tag('ATTACK', { attacker: 'Moss', target: 'Rowan', name: 'Vine' }))]).state;
    assert.deepEqual(both.combat.attacks.map((a) => [a.attacker, a.name]), [['Moss', 'Vine']]);
    // Nobody left who can attack: refused, and the round moves on.
    const alone = play([ai(tag('ENCOUNTER', { enemies: [{ name: 'Rock', hp: 30 }] })), user('x'),
        ai(tag('STATUS', { target: 'Rock', status: 'FEAR', turns: 1 })), user('s'),
        ai(tag('SKIP', { actor: 'Rowan' }) + tag('ATTACK', { attacker: 'Rock', target: 'Rowan' }))]).state;
    assert.equal(alone.combat.round, 2);
});

function spareEncounter(enemies = ['Moss'], mercy = 100, cls = 'NORMAL BATTLE') {
    return {
        ...ai(tag('ENCOUNTER', { class: cls, enemies })),
        extra: { vohad_fixes: [{ op: 'mercy', target: enemies[0], value: mercy }] },
    };
}

test('a final SPARE requests its reaction once and ends the reply without attacks or options', () => {
    const first = spareEncounter();
    const { state } = play([first]);
    const before = structuredClone(state);
    for (const playerMessage of ['[Rowan] SPARE → Moss', 'spare Moss', 'I spare Moss.', 'SPARE']) {
        const prompt = buildStatePrompt(state, { playerMessage });
        assert.match(prompt, /SPARE confirmed.*Moss's SPARE reaction once/);
        assert.match(prompt, /Enemies: Moss SPARED this turn/);
        assert.match(prompt, /battle over/);
        assert.doesNotMatch(prompt, /VOHD_(ATTACK|ENV|OPTIONS)|await confirmation|incoming attack/);
        assert.ok(!rulePhases(state, playerMessage).has('attack'));
        const action = tag('SPARE', { actor: 'Rowan', target: 'Moss' });
        assert.ok(prompt.includes(action));
        const result = play([first, user(playerMessage), ai(action + tag('ATTACK', { attacker: 'Moss' }))]).state;
        assert.equal(result.combat, null);
        assert.equal(result.aftermath.outcome, 'victory');
        assert.equal(result.party[0].hp, 20);
        assert.doesNotMatch(buildStatePrompt(result), /SPARE reaction/);
    }
    assert.deepEqual(state, before);
});

test('a spare only removes that enemy, including from confused attacks and stale attack tags', () => {
    const first = spareEncounter(['Moss', 'Moss King']);
    const playerMessage = '[Rowan] SPARE → Moss';
    const { state } = play([first]);
    state.combat.enemies[0].statuses.CONFUSED = 1;
    const prompt = buildStatePrompt(state, { playerMessage });
    assert.match(prompt, /Attacking now: Moss King \(only these/);
    assert.doesNotMatch(prompt, /Moss is CONFUSED/);
    assert.ok(rulePhases(state, playerMessage).has('attack'));
    const stale = tag('SPARE', { target: 'Moss' }) + tag('ATTACK', { attacker: 'Moss', name: 'Stale' });
    const pending = play([first, user(playerMessage), ai(stale)]).state;
    assert.equal(pending.combat.phase, 'enemy');
    assert.deepEqual(pending.combat.attacks, []);
    const real = tag('ATTACK', { attacker: 'Moss King', name: 'Slam' });
    const result = play([first, user(playerMessage), ai(stale + real)]).state;
    assert.equal(result.combat.phase, 'defense');
    assert.deepEqual(result.combat.attacks.map((a) => [a.attacker, a.name]), [['Moss King', 'Slam']]);
});

test('a SPARE keeps the next companion turn only if another enemy remains', () => {
    const playerMessage = '[Rowan] SPARE → Moss';
    for (const enemies of [['Moss'], ['Moss', 'Pup']]) {
        const { state } = play([spareEncounter(enemies), ai(tag('JOIN', { name: 'Ari' }))]);
        const prompt = buildStatePrompt(state, { playerMessage });
        assert.equal(prompt.includes('Ari acts next'), enemies.length > 1);
        assert.equal(prompt.includes('VOHD_OPTIONS'), enemies.length > 1);
        assert.doesNotMatch(prompt, /VOHD_ATTACK/);
        assert.ok(!rulePhases(state, playerMessage).has('attack'));
    }
});

test('readiness, failed spares and ambiguous commands never pre-confirm a SPARE', () => {
    for (const [first, playerMessage] of [
        [spareEncounter(), '[Rowan] ACT → Moss: CHECK'],
        [spareEncounter(['Moss'], 99), '[Rowan] SPARE → Moss'],
        [spareEncounter(['Moss'], 100, 'CLIMAX BATTLE'), '[Rowan] SPARE → Moss'],
        [spareEncounter(['Moss', 'Pup']), 'spare'],
        [spareEncounter(['Moss King']), 'spare Moss'],
        [spareEncounter(), '[Ari] SPARE → Moss'],
        [spareEncounter(), 'I might spare Moss later'],
    ]) {
        const { state } = play([first]);
        const prompt = buildStatePrompt(state, { playerMessage });
        assert.doesNotMatch(prompt, /SPARE confirmed/);
        assert.match(prompt, /VOHD_ATTACK/);
        assert.ok(rulePhases(state, playerMessage).has('attack'));
    }
});

test('stale attacks cannot pass to a different foe or skip a companion turn', () => {
    const chat = [spareEncounter(['Moss', 'Pup']), ai(tag('JOIN', { name: 'Ari' })),
        user('[Rowan] SPARE → Moss'),
        ai(tag('SPARE', { actor: 'Rowan', target: 'Moss' }) + tag('ATTACK', { attacker: 'Moss' }))];
    const { state } = play(chat);
    assert.equal(state.combat.phase, 'player');
    assert.deepEqual(state.combat.attacks, []);
    assert.match(buildStatePrompt(state), /it is Ari's turn/);
    const result = play([...chat, user('[Ari] SKIP'), ai(tag('SKIP', { actor: 'Ari' }) + tag('ATTACK', { attacker: 'Moss' }))]).state;
    assert.equal(result.combat.phase, 'enemy');
    assert.deepEqual(result.combat.attacks, []);
    assert.match(buildStatePrompt(result), /Attacking now: Pup /);
});

test('only the current LV atmosphere is sent across tier boundaries, with a safe fallback', () => {
    const tiers = [1, 2, 5, 9, 13, 20];
    const text = tiers.map(lv => block('lv' + lv, 'LV ' + lv)).join('\n');
    const all = tiers.map(lv => 'LV ' + lv).join('\n');
    for (const [lv, expected] of [[1, 1], [2, 2], [4, 2], [5, 5], [8, 5], [9, 9], [12, 9], [13, 13], [19, 13], [20, 20], [25, 20]]) {
        for (const state of [play([]).state, play([start()]).state]) {
            state.kills = (lv - 1) * 3;
            const phases = rulePhases(state);
            assert.equal(gateText(text, phases).trim(), 'LV ' + expected);
            assert.deepEqual([...phases].filter(p => p.startsWith('lv')), ['lv' + expected]);
        }
    }
    assert.equal(gateText(text, null), all);
    assert.equal(gateText(text, rulePhases({})), all);
    assert.equal(gateText(text, new Set(['story'])), all);
    assert.equal(gateText(block('lv99', 'Unknown tier.'), rulePhases(play([]).state)), 'Unknown tier.');
});

test('multipart gating trims empty system parts while preserving media and other messages', () => {
    const story = () => ({ type: 'text', text: block('story', 'Sheets and suggestions') });
    const image = { type: 'image_url', image_url: { url: 'picture' } };
    const messages = [
        { role: 'system', content: [story()] },
        { role: 'system', content: [story(), image] },
        { role: 'system', content: [story(), { type: 'text', text: block('combat', 'Battle.') }] },
        { role: 'user', content: 'Attack!' },
    ];
    gateMessages(messages, rulePhases(play([start()]).state));
    assert.deepEqual(messages, [
        { role: 'system', content: [image] },
        { role: 'system', content: [{ type: 'text', text: 'Battle.' }] },
        { role: 'user', content: 'Attack!' },
    ]);
});

test('Team ACTs send attack rules and recent defenses exactly when all turns are spent', () => {
    const chat = [start()];
    defendRound(chat, 'rolled behind the crates');
    chat.push(ai(tag('JOIN', { name: 'Ari' }) + tag('JOIN', { name: 'Bo' })));
    const { state } = play(chat);
    for (const [members, attack] of [['Rowan + Ari', false], ['Rowan + Ari + Bo', true]]) {
        const playerMessage = '[' + members + '] TEAM ACT → Moss: Juggle';
        const prompt = buildStatePrompt(state, { playerMessage });
        assert.equal(rulePhases(state, playerMessage).has('attack'), attack);
        assert.equal(prompt.includes('VOHD_ATTACK'), attack);
        assert.equal(prompt.includes('Recent defenses: Rowan: rolled behind the crates'), attack);
        assert.equal(prompt.includes('Bo acts next.'), !attack);
    }
});
