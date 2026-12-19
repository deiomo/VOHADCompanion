import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTags, replayChat, currentActor, getLv } from '../modules/engine/core.js';
import { buildStatePrompt, fxStateFromEngine } from '../modules/engine/prompt.js';

const ai = (mes, extra) => ({ mes, is_user: false, extra });
const user = (mes) => ({ mes, is_user: true });
const tag = (name, data) => `<!-- VOHD_${name} ${JSON.stringify(data)} -->`;
const play = (chat, opts = {}) => replayChat(chat, { pcName: 'Rowan', ...opts });

test('parses comment, multi-tag and bare-line tags, skipping legacy markers', () => {
    const text = [
        '<!-- VOHD_PLAYER_START -->',
        'Story.',
        '<!-- VOHD_ACT {"actor":"Rowan","target":"Pebblesworth","act":"Wave","verdict":"minor"} VOHD_ATTACK {"attacker":"Pebblesworth","target":"Rowan"} -->',
        'VOHD_SKIP {"actor":"Ari"}',
        '<!-- game_over -->',
    ].join('\n');
    const tags = parseTags(text);
    assert.deepEqual(tags.map((t) => t.name), ['ACT', 'ATTACK', 'SKIP', 'GAME_OVER']);
    assert.equal(tags[0].data.verdict, 'minor');
    assert.equal(tags[1].data.attacker, 'Pebblesworth');
});

test('broken JSON is reported, not applied', () => {
    const { state, events } = play([ai('<!-- VOHD_GOLD {amount: 5 -->')]);
    assert.equal(state.gold, 0);
    assert.match(events.get(0)[0].text, /unreadable JSON/);
});

test('encounter sets HP from the class table and replay is deterministic', () => {
    const chat = [ai(tag('ENCOUNTER', { class: 'normal battle', enemies: ['Pebblesworth', { name: 'Mossie', hp: 12 }] }))];
    const a = play(chat).state;
    const b = play(chat).state;
    assert.equal(a.combat.cls, 'NORMAL BATTLE');
    assert.equal(a.combat.enemies.length, 2);
    const pebble = a.combat.enemies[0];
    assert.ok(pebble.hp >= 10 && pebble.hp <= 20, `hp ${pebble.hp}`);
    assert.equal(a.combat.enemies[1].hp, 12);
    assert.deepEqual(a, b);
});

test('FIGHT damage, nonlethal defeat ends combat in victory with rewards', () => {
    const chat = [
        ai(tag('ENCOUNTER', { class: 'NORMAL BATTLE', enemies: [{ name: 'Bug', hp: 5 }] })),
        user('FIGHT Bug'),
        ai(tag('FIGHT', { actor: 'Rowan', target: 'Bug', verdict: 'hit' })),
    ];
    const { state, events } = play(chat);
    assert.equal(state.combat, null);
    assert.equal(state.kills, 0);
    assert.equal(state.aftermath.outcome, 'victory');
    assert.ok(state.gold >= 7 && state.gold <= 25);
    assert.ok(events.get(2).some((e) => /defeated/.test(e.text)));
    assert.equal(fxStateFromEngine(state).isResult, true);
});

test('lethal kills count toward LV and raise max HP', () => {
    const chat = [ai(tag('ENCOUNTER', { enemies: ['A', 'B', 'C'].map((name) => ({ name, hp: 5 })) }))];
    for (const name of ['A', 'B', 'C']) {
        chat.push(user('x'), ai(tag('FIGHT', { target: name, lethal: true })));
        if (name !== 'C') chat.push(user('x'), ai(tag('ATTACK', { attacker: name === 'A' ? 'B' : 'C', target: 'Rowan' }) + tag('DEFEND', { results: [{ target: 'Rowan', verdict: 'clean' }] })));
    }
    const { state } = play(chat);
    assert.equal(state.kills, 3);
    assert.equal(getLv(state), 2);
    assert.equal(state.party[0].maxHp, 24);
});

test('ACT verdicts, repeat penalty, class caps and SPARE', () => {
    const start = ai(tag('ENCOUNTER', { class: 'MINI-BOSS', enemies: ['Knight'] }));
    const act = (verdict, actName = 'Bow') => ai(tag('ACT', { target: 'Knight', act: actName, verdict }));
    const { state } = play([start, user('x'), act('breakthrough')]);
    const knight = state.combat.enemies[0];
    assert.ok(knight.mercy <= 50 && knight.mercy >= 50, `mini-boss breakthrough capped at 50, got ${knight.mercy}`);

    const normal = ai(tag('ENCOUNTER', { enemies: ['Slime'] }));
    const twice = play([normal, user('x'), ai(tag('ACT', { target: 'Slime', act: 'Pet', verdict: 'meaningful' })),
        user('x'), ai(tag('ATTACK', { target: 'Rowan' }) + tag('DEFEND', { verdict: 'clean' })),
        user('x'), ai(tag('ACT', { target: 'Slime', act: 'pet!', verdict: 'meaningful' }))]);
    const log = [...twice.events.values()].flat().map((e) => e.text).join('\n');
    assert.match(log, /repeated ACT/);

    const spareChat = [normal, user('x'), ai(tag('SPARE', { target: 'Slime' }))];
    const failed = play(spareChat).state;
    assert.equal(failed.combat.enemies[0].state, 'active');
});

test('SPARE works at 100% and climax locks MERCY', () => {
    const spared = play([
        ai(tag('ENCOUNTER', { enemies: ['Slime'] }), { vohad_fixes: [{ op: 'mercy', target: 'Slime', value: 100 }] }), user('x'),
        ai(tag('SPARE', { target: 'Slime' })),
    ]);
    assert.equal(spared.state.combat, null);
    assert.equal(spared.state.aftermath.outcome, 'victory');
    assert.ok(spared.events.get(2).some((e) => /spared Slime/.test(e.text)));

    const climax = play([
        ai(tag('ENCOUNTER', { class: 'CLIMAX BATTLE', enemies: ['Tyrant'] })), user('x'),
        ai(tag('ACT', { target: 'Tyrant', act: 'Plead', verdict: 'breakthrough' })),
    ]).state;
    assert.equal(climax.combat.enemies[0].mercy, 0);
});

test('party takes turns one at a time, then enemies attack, then a new round', () => {
    const chat = [
        ai(tag('JOIN', { name: 'Ari', maxHp: 18 })),
        ai(tag('ENCOUNTER', { enemies: [{ name: 'Rock', hp: 60 }] })),
    ];
    let { state } = play(chat);
    assert.equal(currentActor(state).name, 'Rowan');

    chat.push(user('Rowan acts'), ai(tag('ACT', { actor: 'Rowan', target: 'Rock', act: 'Wave', verdict: 'minor' })));
    ({ state } = play(chat));
    assert.equal(state.combat.phase, 'player');
    assert.equal(currentActor(state).name, 'Ari');
    assert.match(buildStatePrompt(state), /it is Ari's turn/);
    assert.match(buildStatePrompt(state), /last party turn/);

    chat.push(user('Ari acts'), ai(tag('FIGHT', { actor: 'Ari', target: 'Rock' })));
    ({ state } = play(chat));
    assert.equal(state.combat.phase, 'enemy');

    chat.push(user('wait'), ai(tag('ATTACK', { attacker: 'Rock', target: 'ALL', name: 'Rockslide' })));
    ({ state } = play(chat));
    assert.equal(state.combat.phase, 'defense');
    assert.equal(state.combat.attacks[0].hits.length, 2);

    chat.push(user('we dodge'), ai(tag('DEFEND', { results: [{ target: 'Rowan', verdict: 'clean' }, { target: 'Ari', verdict: 'glancing' }] })));
    ({ state } = play(chat));
    assert.equal(state.combat.round, 2);
    assert.equal(state.combat.phase, 'player');
    assert.equal(state.party[0].hp, 20);
    assert.ok(state.party[1].hp < 18);
});

test('team ACT uses both turns; invalid team ACT falls back to solo', () => {
    const base = [ai(tag('JOIN', { name: 'Ari' })), ai(tag('ENCOUNTER', { enemies: [{ name: 'Rock', hp: 60 }] })), user('x')];
    const team = play([...base, ai(tag('ACT', { actor: 'Rowan', team: ['Rowan', 'Ari'], target: 'Rock', act: 'Duet', verdict: 'meaningful' }))]).state;
    assert.equal(team.combat.phase, 'enemy');

    const bad = play([...base, ai(tag('ACT', { actor: 'Rowan', target: 'Rock', act: 'Solo', verdict: 'minor' })), user('x'),
        ai(tag('ACT', { actor: 'Ari', team: ['Ari', 'Rowan'], target: 'Rock', act: 'Duet', verdict: 'minor' }))]);
    assert.ok([...bad.events.values()].flat().some((e) => /solo ACT/.test(e.text)));
});

test('downed members are skipped and a full wipe is game over', () => {
    const chat = [
        ai(tag('JOIN', { name: 'Ari', maxHp: 8 })),
        ai(tag('ENCOUNTER', { class: 'BOSS', enemies: [{ name: 'Titan', hp: 200 }] })), user('x'),
        ai(tag('SKIP', { actor: 'Rowan' })), user('x'), ai(tag('SKIP', { actor: 'Ari' })), user('x'),
        ai(tag('ATTACK', { attacker: 'Titan', target: 'Ari' })), user('x'),
        ai(tag('DEFEND', { results: [{ target: 'Ari', verdict: 'full' }] }) + tag('HP', { target: 'Ari', amount: -99 })),
    ];
    let { state } = play(chat);
    assert.equal(state.party[1].downed, true);
    assert.equal(currentActor(state).name, 'Rowan');
    chat.push(user('x'), ai(tag('SKIP', { actor: 'Rowan' })));
    ({ state } = play(chat));
    assert.equal(state.combat.phase, 'enemy', 'downed Ari is skipped');
    chat.push(user('x'), ai(tag('HP', { target: 'Rowan', amount: -999 })));
    ({ state } = play(chat));
    assert.equal(state.gameOver, true);
    assert.equal(fxStateFromEngine(state).isGameOver, true);
});

test('items heal, revive, run out; gold cannot go negative', () => {
    const chat = [
        ai(tag('GIVE', { item: 'Fizzy Plum', qty: 1, heal: 8 }) + tag('GOLD', { amount: 10 }) + tag('HP', { target: 'Rowan', amount: -10 })),
        user('x'), ai(tag('ITEM', { item: 'fizzy plum' }) + tag('GOLD', { amount: -50 })),
        user('x'), ai(tag('ITEM', { item: 'Fizzy Plum' })),
    ];
    const { state, events } = play(chat);
    assert.equal(state.party[0].hp, 18);
    assert.equal(state.inventory.length, 0);
    assert.equal(state.gold, 10);
    assert.ok(events.get(2).some((e) => /only 10/.test(e.text)));
    assert.ok(events.get(4).some((e) => /no "Fizzy Plum"/.test(e.text)));
});

test('defense verdicts scale damage and counters inspire', () => {
    const run = (verdict) => play([
        ai(tag('ENCOUNTER', { class: 'MINI-BOSS', enemies: [{ name: 'Knight', hp: 40 }] })), user('x'),
        ai(tag('SKIP', {}) + tag('ATTACK', { attacker: 'Knight', target: 'Rowan', name: 'Slash' })), user('x'),
        ai(tag('DEFEND', { results: [{ target: 'Rowan', verdict }] })),
    ]).state;
    const full = 20 - run('full').party[0].hp;
    const half = 20 - run('glancing').party[0].hp;
    assert.ok(full >= 5 && full <= 7, `mini-boss hit ~30% of 20, got ${full}`);
    assert.equal(half, Math.max(1, Math.round(full / 2)));
    assert.equal(run('clean').party[0].hp, 20);
    assert.equal(run('counter').party[0].statuses.INSPIRED, 1, 'INSPIRED from a counter lasts into the next round');
    const nextRound = play([
        ai(tag('ENCOUNTER', { enemies: [{ name: 'Slime', hp: 40 }] })), user('x'),
        ai(tag('SKIP', {}) + tag('ATTACK', { target: 'Rowan' })), user('x'),
        ai(tag('DEFEND', { verdict: 'counter' })), user('x'),
        ai(tag('FIGHT', { target: 'Slime' })),
    ]);
    assert.equal(nextRound.state.party[0].statuses.INSPIRED, undefined, 'used up by the FIGHT');
});

test('aftermath prompt asks for the dropped item, once', () => {
    let found = null;
    for (let seed = 0; seed < 60 && !found; seed++) {
        const chat = [ai(tag('ENCOUNTER', { enemies: [{ name: 'Bug', hp: 1 }] })), user('x'), ai(tag('FIGHT', { target: 'Bug', verdict: 'critical', try: seed }))];
        const { state } = play(chat);
        if (state.aftermath?.drop) found = chat;
    }
    assert.ok(found, 'some seed drops an item');
    assert.match(buildStatePrompt(play(found).state), /an item dropped/);
    const after = play([...found, user('look'), ai('Nice.')]).state;
    assert.doesNotMatch(buildStatePrompt(after), /an item dropped/);
});

test('fixes stored on messages correct the state', () => {
    const chat = [ai(tag('GOLD', { amount: 5 }), { vohad_fixes: [{ op: 'gold', value: 99 }, { op: 'hp', target: 'Rowan', value: 3 }] })];
    const { state, events } = play(chat);
    assert.equal(state.gold, 99);
    assert.equal(state.party[0].hp, 3);
    assert.ok(events.get(0).some((e) => e.kind === 'fix'));
});

test('prompt stays short', () => {
    const chat = [ai(tag('JOIN', { name: 'Ari' }) + tag('GIVE', { item: 'Bun', heal: 3 })), ai(tag('ENCOUNTER', { enemies: ['A', 'B'] }))];
    const prompt = buildStatePrompt(play(chat).state);
    assert.ok(prompt.length < 1600, `prompt is ${prompt.length} chars`);
});

test('no-game-over option turns a wipe into a defeat', () => {
    const chat = [
        ai(tag('ENCOUNTER', { class: 'BOSS', enemies: [{ name: 'Titan', hp: 200 }] })), user('x'),
        ai(tag('HP', { target: 'Rowan', amount: -999 })),
    ];
    const strict = play(chat).state;
    assert.equal(strict.gameOver, true);
    const soft = play(chat, { noGameOver: true }).state;
    assert.equal(soft.gameOver, false);
    assert.equal(soft.combat, null);
    assert.equal(soft.aftermath.outcome, 'defeat');
    assert.equal(soft.party[0].hp, 1);
    assert.match(buildStatePrompt(soft), /DEFEAT/);
});

test('arena (ENV) is set with the encounter, updated per list, and shown to the AI', () => {
    const start = ai(tag('ENCOUNTER', {
        enemies: [{ name: 'Bug', hp: 30 }],
        env: { objects: ['Loose crate', 'Rope'], bystanders: ['None'], factors: ['Dim light'] },
    }));
    let { state } = play([start]);
    assert.deepEqual(state.combat.env, { objects: ['Loose crate', 'Rope'], bystanders: [], factors: ['Dim light'] });
    let prompt = buildStatePrompt(state);
    assert.match(prompt, /Arena: Objects: Loose crate, Rope \| Bystanders: none \| Factors: Dim light/);

    ({ state } = play([start, user('FIGHT'), ai(`${tag('FIGHT', { actor: 'Rowan', target: 'Bug', verdict: 'miss' })}${tag('ATTACK', { attacker: 'Bug', target: 'Rowan' })}${tag('ENV', { objects: ['Broken crate'] })}`)]));
    assert.equal(state.combat.phase, 'defense');
    assert.deepEqual(state.combat.env.objects, ['Broken crate']);
    assert.deepEqual(state.combat.env.factors, ['Dim light'], 'lists not given are kept');
    prompt = buildStatePrompt(state);
    assert.match(prompt, /Broken crate/);
});

test('the AI is asked for the arena when the fight has none and on every enemy turn', () => {
    const start = ai(tag('ENCOUNTER', { enemies: [{ name: 'Bug', hp: 30 }] }));
    let { state } = play([start, ai(tag('JOIN', { name: 'Ari', hp: 15 }))]);
    assert.match(buildStatePrompt(state), /Arena: not described yet/);
    assert.match(buildStatePrompt(state), /VOHD_ENV/);
    ({ state } = play([start, ai(tag('ENV', { objects: [] })), ai(tag('JOIN', { name: 'Ari', hp: 15 }))]));
    assert.doesNotMatch(buildStatePrompt(state), /YOUR JOB.*VOHD_ENV/s, 'not asked again mid-round once described');
    ({ state } = play([start, ai(tag('ENV', { objects: [] })), ai(tag('FIGHT', { actor: 'Rowan', target: 'Bug', verdict: 'miss' }))]));
    assert.equal(state.combat.phase, 'enemy');
    assert.match(buildStatePrompt(state), /YOUR JOB.*VOHD_ENV/s);
    assert.equal(play([ai(tag('ENV', { objects: ['x'] }))]).state.combat, null, 'ignored outside combat');
});

test('MERCY caps scale with the verdict, and Team ACTs get double', () => {
    const boss = ai(tag('ENCOUNTER', { class: 'BOSS', enemies: ['Queen'] }) + tag('JOIN', { name: 'Ari', maxHp: 18 }));
    const mercyAfter = (act) => play([boss, user('x'), ai(tag('ACT', { target: 'Queen', act: 'Talk', ...act }))]).state.combat.enemies[0].mercy;
    assert.ok(mercyAfter({ verdict: 'minor' }) <= 5);
    assert.equal(mercyAfter({ verdict: 'meaningful' }), 10);
    assert.equal(mercyAfter({ verdict: 'breakthrough' }), 15);
    assert.equal(mercyAfter({ verdict: 'meaningful', team: ['Rowan', 'Ari'] }), 20);
    assert.equal(mercyAfter({ verdict: 'breakthrough', team: ['Rowan', 'Ari'] }), 30);
    const mini = ai(tag('ENCOUNTER', { class: 'MINI-BOSS', enemies: ['Knight'] }));
    const miniMercy = (verdict) => play([mini, user('x'), ai(tag('ACT', { target: 'Knight', act: 'Bow', verdict }))]).state.combat.enemies[0].mercy;
    assert.ok(miniMercy('minor') <= 10);
    assert.ok(miniMercy('meaningful') >= 20 && miniMercy('meaningful') <= 25);
});

test('statuses boost MERCY after the cap, limited to x2 together', () => {
    const boss = ai(tag('ENCOUNTER', { class: 'BOSS', enemies: ['Queen'] }));
    const act = ai(tag('ACT', { target: 'Queen', act: 'Talk', verdict: 'meaningful' }));
    const flustered = tag('STATUS', { target: 'Queen', status: 'FLUSTERED', turns: 2 });
    const inspired = tag('STATUS', { target: 'Rowan', status: 'INSPIRED', turns: 2 });
    assert.equal(play([ai(tag('ENCOUNTER', { class: 'BOSS', enemies: ['Queen'] }) + flustered), user('x'), act]).state.combat.enemies[0].mercy, 15);
    const both = play([ai(tag('ENCOUNTER', { class: 'BOSS', enemies: ['Queen'] }) + flustered + inspired), user('x'), act]).state;
    assert.equal(both.combat.enemies[0].mercy, 20, '1.5 x 1.5 is limited to x2');
    assert.equal(both.party[0].statuses.INSPIRED, undefined, 'INSPIRED used because it added MERCY');
    assert.equal(play([boss, user('x'), act]).state.combat.enemies[0].mercy, 10);
});

test('INSPIRED is kept when it would add nothing', () => {
    const start = ai(tag('ENCOUNTER', { class: 'BOSS', enemies: ['Queen'] }) + tag('STATUS', { target: 'Rowan', status: 'INSPIRED', turns: 2 }));
    const limited = ai(tag('ENCOUNTER', { class: 'BOSS', enemies: ['Queen'] }) + tag('STATUS', { target: 'Rowan', status: 'INSPIRED', turns: 2 })
        + tag('STATUS', { target: 'Queen', status: 'FLUSTERED', turns: 2 }) + tag('STATUS', { target: 'Queen', status: 'TIRED', turns: 2 }));
    const ineffective = play([start, user('x'), ai(tag('ACT', { target: 'Queen', act: 'Shrug', verdict: 'ineffective' }))]).state;
    assert.ok(ineffective.party[0].statuses.INSPIRED, 'kept after an ineffective ACT');
    const miss = play([start, user('x'), ai(tag('FIGHT', { target: 'Queen', verdict: 'miss' }))]).state;
    assert.ok(miss.party[0].statuses.INSPIRED, 'kept after a missed FIGHT');
    const stacked = play([limited, user('x'), ai(tag('ACT', { target: 'Queen', act: 'Talk', verdict: 'meaningful' }))]).state;
    assert.equal(stacked.combat.enemies[0].mercy, 20, 'FLUSTERED x TIRED = 1.875 (19); INSPIRED only lifts it to the x2 limit (20)');
    assert.equal(stacked.party[0].statuses.INSPIRED, undefined, 'used, since it still added 1');
});

test('the repeat penalty applies after the cap', () => {
    const start = ai(tag('ENCOUNTER', { class: 'BOSS', enemies: ['Queen'] }) + tag('JOIN', { name: 'Ari', maxHp: 18 }));
    const { state, events } = play([start, user('x'),
        ai(tag('ACT', { actor: 'Rowan', target: 'Queen', act: 'Talk', verdict: 'meaningful' })), user('x'),
        ai(tag('ACT', { actor: 'Ari', target: 'Queen', act: 'Talk', verdict: 'meaningful' }))]);
    assert.equal(state.combat.enemies[0].mercy, 15, '10 then 5');
    assert.match(events.get(4)[0].text, /BOSS cap; repeated ACT, weaker/);
});

test('a Team ACT from the HUD tells the AI who acts next, or to write the attacks', () => {
    const start = ai(tag('ENCOUNTER', { enemies: [{ name: 'Bug', hp: 30 }] }) + tag('JOIN', { name: 'Ari', maxHp: 18 }) + tag('JOIN', { name: 'Bo', maxHp: 18 })
        + tag('ENV', { objects: [] }));
    const { state } = play([start]);
    const job = (playerMessage) => buildStatePrompt(state, { playerMessage }).split('**YOUR JOB THIS REPLY** :\n')[1];

    const all = job('[Rowan + Ari + Bo] TEAM ACT → Bug: Sing together');
    assert.match(all, /Team ACT for Rowan \+ Ari \+ Bo/);
    assert.match(all, /"team":\["Rowan","Ari","Bo"\]/);
    assert.match(all, /all party turns are spent.*VOHD_ATTACK/s);
    assert.doesNotMatch(all, /VOHD_OPTIONS/);

    const two = job('[Rowan + Ari] TEAM ACT → Bug: Juggle');
    assert.match(two, /Bo acts next\.\n\*  end with `VOHD_OPTIONS` for that member/);
    assert.doesNotMatch(two, /VOHD_ATTACK/);

    const solo = job('[Rowan] ACT → Bug: Wave');
    assert.match(solo, /it is Rowan's turn/);
    assert.match(solo, /Ari acts next/);
    assert.match(solo, /when a Team ACT spends several turns/);

    // The engine agrees: after the full-party Team ACT nobody is left, so the enemies move next.
    const after = play([start, user('[Rowan + Ari + Bo] TEAM ACT → Bug: Sing together'),
        ai(tag('ACT', { actor: 'Rowan', team: ['Rowan', 'Ari', 'Bo'], target: 'Bug', act: 'Sing together', verdict: 'minor' }))]).state;
    assert.equal(after.combat.phase, 'enemy');
});

test('LV makes the PC hit much harder and take relatively less damage', () => {
    const lv5 = ai(tag('JOIN', { name: 'Ari', maxHp: 18 }), { vohad_fixes: [{ op: 'kills', value: 12 }] });
    const boss = ai(tag('ENCOUNTER', { class: 'BOSS', enemies: [{ name: 'Queen', hp: 150 }] }));
    const base = play([lv5]).state;
    for (let i = 0; i < 5; i++) {
        const queen = play([lv5, ai(tag('ENCOUNTER', { class: 'BOSS', enemies: [`Queen${i}`] }))]).state.combat.enemies[0];
        assert.ok(queen.maxHp >= 108 && queen.maxHp <= 162, `BOSS HP grows 20% per LV: ${queen.maxHp}`);
    }
    assert.equal(getLv(base), 5);
    assert.equal(base.party[0].maxHp, 36);

    const pcHit = play([lv5, boss, user('x'), ai(tag('FIGHT', { actor: 'Rowan', target: 'Queen', verdict: 'hit' }))]).state;
    const pcDamage = 150 - pcHit.combat.enemies[0].hp;
    assert.ok(pcDamage >= 16 && pcDamage <= 21, `PC at LV 5 deals 1d6+15, got ${pcDamage}`);

    const ariHit = play([lv5, boss, user('x'), ai(tag('SKIP', { actor: 'Rowan' })), user('x'),
        ai(tag('FIGHT', { actor: 'Ari', target: 'Queen', verdict: 'hit' }))]).state;
    const ariDamage = 150 - ariHit.combat.enemies[0].hp;
    assert.ok(ariDamage >= 12 && ariDamage <= 17, `companion at LV 5 deals 1d6+11, got ${ariDamage}`);

    const attacked = play([lv5, boss, user('x'), ai(tag('SKIP', { actor: 'Rowan' }) + tag('SKIP', { actor: 'Ari' })
        + tag('ATTACK', { attacker: 'Queen', target: 'Rowan' }))]).state;
    const incoming = attacked.combat.attacks[0].hits[0].damage;
    assert.ok(incoming >= 10 && incoming <= 14, `BOSS hit: 20 base HP x 0.5 x 1.2 (LV growth) x 0.8-1.2, got ${incoming}`);

    for (let i = 0; i < 5; i++) {
        const normal = play([lv5, ai(tag('ENCOUNTER', { enemies: [`Slime${i}`] }))]).state.combat.enemies[0];
        assert.ok(normal.maxHp >= 14 && normal.maxHp <= 28, `NORMAL HP grows 10% per LV: ${normal.maxHp}`);
    }
});

test('bosses always drop an item, and a forgotten drop is reported', () => {
    for (let seed = 0; seed < 10; seed++) {
        const won = play([ai(tag('ENCOUNTER', { class: 'BOSS', enemies: ['Queen'] }), { vohad_fixes: [{ op: 'mercy', target: 'Queen', value: 100 }] }), user('x'),
            ai(tag('SPARE', { target: 'Queen', try: seed }))]).state;
        assert.equal(won.aftermath.drop, true, `BOSS drop at seed ${seed}`);
    }
    const win = [ai(tag('ENCOUNTER', { class: 'BOSS', enemies: ['Queen'] }), { vohad_fixes: [{ op: 'mercy', target: 'Queen', value: 100 }] }), user('x'), ai(tag('SPARE', { target: 'Queen' }))];
    const forgot = play([...win, user('loot?'), ai('You dust yourself off.')]);
    assert.match(forgot.events.get(4)[0].text, /never given/);
    const given = play([...win, user('loot?'), ai(tag('GIVE', { item: 'Crown Shard', heal: 6 }))]);
    assert.ok(!given.events.get(4).some((e) => /never given/.test(e.text)));
    assert.equal(given.state.inventory[0].name, 'Crown Shard');
    const later = play([...win, user('loot?'), ai(tag('GIVE', { item: 'Crown Shard' })), user('x'), ai('Onward.')]);
    assert.ok(!(later.events.get(6) ?? []).some((e) => /never given/.test(e.text)), 'only checked once');
});

test('healing items from the story are capped at half the PC max HP', () => {
    const { state, events } = play([ai(tag('GIVE', { item: 'Elixir', heal: 999 }) + tag('GIVE', { item: 'Plum', heal: 8 }))]);
    assert.equal(state.inventory.find((i) => i.name === 'Elixir').heal, 10);
    assert.equal(state.inventory.find((i) => i.name === 'Plum').heal, 8);
    assert.match(events.get(0)[0].text, /heal at most 10/);
    const lv5 = play([ai('', { vohad_fixes: [{ op: 'kills', value: 12 }] }), ai(tag('GIVE', { item: 'Elixir', heal: 999 }))]).state;
    assert.equal(lv5.inventory[0].heal, 18, 'cap grows with max HP');
    const manual = play([ai('', { vohad_fixes: [{ op: 'give', item: 'Elixir', heal: 50 }] })]).state;
    assert.equal(manual.inventory[0].heal, 50, '/vohad give is not capped');
});

test('replay marks the messages of a fight: the replies that start, continue and end it, and the commands', () => {
    const chat = [
        ai('Story before the fight.'),
        user('Let us go.'),
        ai(`A slime appears! ${tag('ENCOUNTER', { class: 'NORMAL BATTLE', enemies: [{ name: 'Slime', hp: 1 }] })}`),
        user('[Rowan] FIGHT → Slime'),
        ai(`Rowan swings. ${tag('FIGHT', { actor: 'Rowan', target: 'Slime', verdict: 'hit' })}`),
        user('We walk on.'),
        ai('Story after the fight.'),
    ];
    const { state, battle } = play(chat);
    assert.equal(state.combat, null);
    assert.deepEqual([...battle], [[2, 'reply'], [3, 'command'], [4, 'reply']]);
});

test('hidden messages (/hide, memory extensions) still count; real system messages do not', () => {
    const chat = [
        ai(tag('GIVE', { item: 'Fizzy Plum', qty: 2, heal: 8 }) + tag('GOLD', { amount: 15 }) + tag('JOIN', { name: 'Ari', maxHp: 18 })),
        user('go'), ai(tag('ENCOUNTER', { enemies: [{ name: 'Rock', hp: 60 }] })),
        user('FIGHT'), ai(tag('FIGHT', { actor: 'Rowan', target: 'Rock', verdict: 'hit' })),
    ];
    const visible = play(chat).state;
    // SillyTavern's /hide only sets is_system on the messages.
    const hidden = play(chat.map((m, i) => (i < 4 ? { ...m, is_system: true } : m))).state;
    assert.deepEqual(hidden, visible);
    assert.equal(hidden.gold, 15);
    assert.equal(hidden.party.length, 2);
    assert.ok(hidden.combat);

    // /sys narration, /comment and tool calls are not story replies, even with tag-like text.
    const narrator = { mes: tag('GOLD', { amount: 99 }), is_user: false, is_system: true, name: 'Narrator', extra: { type: 'narrator' } };
    const comment = { mes: tag('GOLD', { amount: 99 }), is_user: false, is_system: true, extra: { type: 'comment' } };
    const tool = { mes: tag('GOLD', { amount: 99 }), is_user: false, is_system: true, extra: { tool_invocations: [] } };
    const notice = { mes: tag('GOLD', { amount: 99 }), is_user: false, is_system: true, name: 'SillyTavern System' };
    assert.equal(play([...chat, narrator, comment, tool, notice]).state.gold, 15);
});

test('no soft-locks: attacks from enemies not fighting, and every enemy afraid', () => {
    // The AI attacks with a defeated enemy: counted as the one still fighting, so the fight goes on.
    const chat = [
        ai(tag('ENCOUNTER', { enemies: [{ name: 'Rock', hp: 5 }, { name: 'Moss', hp: 40 }] })), user('x'),
        ai(tag('FIGHT', { target: 'Rock', verdict: 'critical' }) + tag('ATTACK', { attacker: 'Rock', target: 'Rowan' })),
    ];
    const { state, events } = play(chat);
    assert.equal(state.combat.phase, 'defense');
    assert.equal(state.combat.attacks[0].attacker, 'Moss');
    assert.ok(events.get(2).some((e) => /"Rock" isn't fighting; the attack was counted as Moss's/.test(e.text)));
    assert.match(buildStatePrompt(play(chat.slice(0, 1)).state), /Combat:/);

    // Every enemy has FEAR: the enemy turn passes instead of waiting for refused attacks.
    const afraid = play([
        ai(tag('ENCOUNTER', { enemies: [{ name: 'Pup', hp: 30 }] })), user('x'),
        ai(tag('STATUS', { target: 'Pup', status: 'FEAR', turns: 1 }) + tag('SKIP', {})),
    ]);
    assert.equal(afraid.state.combat.phase, 'player');
    assert.equal(afraid.state.combat.round, 2);
    assert.ok(afraid.events.get(2).some((e) => /too afraid to attack. Next round/.test(e.text)));
});

test('the enemy-turn prompt names who attacks and who is too afraid', () => {
    const { state } = play([
        ai(tag('ENCOUNTER', { enemies: [{ name: 'Rock', hp: 5 }, { name: 'Moss', hp: 40 }, { name: 'Pup', hp: 30 }] })), user('x'),
        ai(tag('STATUS', { target: 'Pup', status: 'FEAR', turns: 2 }) + tag('FIGHT', { target: 'Rock', verdict: 'critical' })),
    ]);
    assert.equal(state.combat.phase, 'enemy');
    const prompt = buildStatePrompt(state);
    assert.match(prompt, /Attacking now: Moss \(only these/);
    assert.match(prompt, /Pup has FEAR and doesn't attack/);
});

test('effects use the engine outcome, including an automatic victory', () => {
    const start = ai(tag('ENCOUNTER', { enemies: [{ name: 'Bug', hp: 5 }] }));
    for (const outcome of ['victory', 'escape', 'truce']) {
        const end = outcome === 'victory'
            ? tag('FIGHT', { target: 'Bug', verdict: 'critical' })
            : tag('END', { outcome });
        const { state } = play([start, user('act'), ai(end)]);
        const fx = fxStateFromEngine(state);
        assert.equal(fx.isResult, true);
        assert.equal(fx.outcome, outcome);
        assert.equal(fx.isGameOver, false);
        assert.equal(state.aftermath.recap.outcome, outcome);
    }
});

test('effects do not celebrate a reset, defeat, or game over', () => {
    const start = ai(tag('ENCOUNTER', { enemies: ['Bug'] }));
    const down = ai(tag('HP', { target: 'Rowan', amount: -999 }));
    const gameOver = fxStateFromEngine(play([start, user('act'), down]).state);
    const defeat = fxStateFromEngine(play([start, user('act'), down], { noGameOver: true }).state);
    const reset = fxStateFromEngine(play([start, ai('end', { vohad_fixes: [{ op: 'end' }] })]).state);
    assert.equal(gameOver.isGameOver, true);
    assert.equal(defeat.isGameOver, false);
    assert.equal(defeat.outcome, 'defeat');
    assert.equal(reset.outcome, null);
    for (const fx of [reset, defeat, gameOver]) {
        assert.equal(fx.inCombat, false);
        assert.equal(fx.isResult, false);
    }
});
