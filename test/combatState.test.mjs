import assert from 'node:assert/strict';
import test from 'node:test';
import { IDLE_STATE, parseCombatState } from '../modules/combatState.js';

const boss = { mes: '<!-- VOHD_PLAYER_START -->\n[CLASS]\nBOSS' };
const defense = { mes: '<!--vohd_defense_start-->' };
const result = '<!-- VOHD_RESULT_START -->';

for (const outcome of ['victory', 'escape', 'truce']) {
    test(`reads ${outcome} from a preset result`, () => {
        const mes = `${result}\r\n[outcome] \r\n ${outcome.toUpperCase()}  \r\n[CLASS]\r\nBOSS`;
        assert.deepEqual(parseCombatState([boss, { mes }]), { ...IDLE_STATE, isResult: true, outcome });
    });
}

test('legacy results default to victory, game over stays distinct', () => {
    assert.equal(parseCombatState([{ mes: result }]).outcome, 'victory');
    assert.deepEqual(parseCombatState([{ mes: result + '\n<!-- game_over -->' }]), { ...IDLE_STATE, isGameOver: true });
});

test('ignores ordinary dialogue, user messages, and system markers', () => {
    const chat = [boss, defense, { mes: result, is_user: true }, { mes: result, is_system: true, name: 'SillyTavern System' }, { mes: 'Next?' }];
    assert.deepEqual(parseCombatState(chat), { ...IDLE_STATE, inCombat: true, isDefense: true, battleClass: 'BOSS' });
});

test('uses the latest block, without borrowing a class across results', () => {
    const mes = [boss.mes, result, '[OUTCOME]', 'TRUCE', '[CLASS]', 'BOSS', defense.mes].join('\n');
    assert.deepEqual(parseCombatState([{ mes }]), { ...IDLE_STATE, inCombat: true, isDefense: true, battleClass: 'NORMAL BATTLE' });
    assert.equal(parseCombatState([{ mes: defense.mes + '\n' + boss.mes }]).isDefense, false);
    assert.equal(parseCombatState([boss, { mes: result }, defense]).battleClass, 'NORMAL BATTLE');
});

test('manual reset blocks prior phases but permits new ones', () => {
    const stopped = new WeakSet([boss]);
    assert.deepEqual(parseCombatState([boss], stopped), IDLE_STATE);
    assert.equal(parseCombatState([boss, defense], stopped).battleClass, 'NORMAL BATTLE');
});

test('hidden story messages still count and typed system messages do not', () => {
    const chat = [{ ...boss, is_system: true }, { mes: result, is_system: true, extra: { type: 'comment' } }];
    assert.equal(parseCombatState(chat).battleClass, 'BOSS');
});
