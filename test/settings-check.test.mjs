import test from 'node:test';
import assert from 'node:assert';
import load from './lib/load.mjs';

const { SettingsCheck: S } = load('settingscheck/settings-check.js');

// The numbers that a BlackBox X32 lists
const all = [0, 1, 2, 3, 4, 5, 6, 8, 9, ...Array.from({ length: 29 }, (_, i) => i + 10).filter(n => n != 38), 39, 40, 43, 44, 45, 46,
  62, 63, 64, 65, 70, 73, 74, 75, 100, 101, 102, 110, 111, 112, 120, 121, 122, 130, 131, 132, 320, 322, 341, 342, 343, 398, 481].map(n => '$' + n);
const list = keys => Object.fromEntries(keys.map(key => [key, key == '$74' ? 'name' : '10.000']));

test('a complete list has nothing missing', () => {
  assert.deepEqual(S.missing(list(all), all), []);
  assert.deepEqual(S.missing(list(all), []), []);
});

test('a lost block is noticed, also the first time', () => {
  const lost = list(all.filter(key => +key.substr(1) <= 36 || +key.substr(1) >= 342));
  assert.equal(S.missing(lost, []).length, 12);
  const missing = S.missing(lost, all);
  assert.equal(missing[0], '$37');
  assert.equal(missing.at(-1), '$341');
  assert.match(S.describe(missing), /^\d+ settings between \$37 and \$341$/);
});

test('a lost setting that nothing needs is noticed when it was there before', () => {
  const keys = all.filter(key => key != '$39');
  assert.deepEqual(S.missing(list(keys), []), []);
  assert.deepEqual(S.missing(list(keys), all), ['$39']);
  assert.equal(S.isEssential('$39'), false);
});

test('a garbled value is noticed', () => {
  assert.deepEqual(S.missing({ ...list(all), $131: '12<Idle|MPos:0.0' }, all), ['$131']);
  assert.deepEqual(S.missing({ ...list(all), $131: undefined }, all), ['$131']);
});
