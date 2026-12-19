import test from 'node:test';
import assert from 'node:assert/strict';
import { replayChat } from '../modules/engine/core.js';
import { buildStatePrompt } from '../modules/engine/prompt.js';
import { ALIFE_FIELDS, LOCATION_FIELDS, NEWS_FIELDS, NPC_FIELDS, SCENE_FIELDS, SCENE_LISTS, createWorld } from '../modules/trackers/core.js';
import { buildTrackerRequest } from '../modules/trackers/prompt.js';

test('Voyage MD keeps the V5 engine marker, turn instructions and exact tags', () => {
    const { state } = replayChat([{ mes: '<!-- VOHD_ENCOUNTER {"enemies":[{"name":"Moss"}]} -->' }], { pcName: 'Rowan' });
    const [header, job] = buildStatePrompt(state).split('\n**YOUR JOB THIS REPLY** :\n');
    assert.match(header, /^#### Rule: \[VOHAD ENGINE\]\n/);
    assert.match(header, /PC: Rowan HP 20\/20/);
    assert.match(header, /Enemies: Moss HP/);
    assert.ok(job.split('\n').every(line => line.startsWith('*  ')));
    assert.match(job, /"actor":"Rowan"/);
    for (const tag of ['FIGHT', 'ACT', 'ITEM', 'SPARE', 'SKIP', 'ATTACK', 'ENV']) {
        assert.ok(job.includes('`VOHD_' + tag + '`'));
    }
    assert.match(job, /leave attacks unresolved/);
});

test('Voyage MD tracker instructions retain a complete, parseable JSON example', () => {
    const [system, request] = buildTrackerRequest(createWorld(), [{ name: 'GM', text: 'The bell rings.' }]);
    assert.match(system.content, /^#### Tracker: VOHAD world update\n/);
    assert.match(system.content, /ONE JSON object only/);
    const example = JSON.parse(system.content.split('**example** :\n')[1]);
    const fields = (record) => Object.keys(record).sort();
    assert.deepEqual(fields(example.scene), [...SCENE_FIELDS].sort());
    assert.deepEqual(fields(example.alife), [...ALIFE_FIELDS].sort());
    for (const key of SCENE_LISTS) assert.ok(Array.isArray(example.scene[key]));
    for (const key of ALIFE_FIELDS) assert.ok(Array.isArray(example.alife[key]));
    assert.deepEqual(fields(example.npcs[0]), [...NPC_FIELDS, 'tier'].sort());
    assert.deepEqual(fields(example.locations[0]), [...LOCATION_FIELDS].sort());
    assert.deepEqual(fields(example.news[0]), [...NEWS_FIELDS].sort());
    assert.match(request.content, /^#### Tracker: current world\n\*  Scene:/);
    assert.match(request.content, /\*\*story \(oldest first\)\*\* :\nGM: The bell rings\./);
    assert.match(request.content, /JSON only\.$/);
});
