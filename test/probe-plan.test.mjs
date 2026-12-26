import test from 'node:test';
import assert from 'node:assert';
import load from './lib/load.mjs';

const { ProbePlan: P } = load('jobcheck/gcode-analysis.js', 'probeprep/probe-plan.js');

const start = { x: -1000, y: -1100, z: -40 };
const options = { xy: true, bit: 6.35, plate: { thickness: 9, edge: 10 } };
const hit = (x, y, z) => ({ x, y, z, ok: true });
const miss = { x: 0, y: 0, z: 0, ok: false };
// What the routine reports with the stock corner at X-999, Y-1101 and its top at Z-55
const good = () => [hit(-977.5, -1077.5, -46.02), hit(-977.5, -1077.5, -46), miss,
  hit(-1012.18, -1090, -52), hit(-1012.175, -1090, -52), miss, hit(-985, -1114.19, -52), hit(-985, -1114.175, -52)];

test('finds the corner from the contacts', () => {
  const c = P.corner(good(), start, options);
  assert.ok(Math.abs(c.x + 999) < 1e-6 && Math.abs(c.y + 1101) < 1e-6 && Math.abs(c.z + 55) < 1e-6);
  assert.deepEqual(P.corner(good().slice(0, 2), start, { ...options, xy: false }), { z: -55 });
});

test('does not trust contacts that make no sense', () => {
  assert.ok(P.corner(good().slice(0, 7), start, options).error);
  const bounce = good(); bounce[4] = hit(-1011, -1090, -52);
  assert.match(P.corner(bounce, start, options).error, /apart/);
  assert.match(P.corner(good(), { ...start, x: -980 }, options).error, /8 mm/);
  const lost = good(); lost[7] = miss;
  assert.match(P.corner(lost, start, options).error, /Y/);
});

test('the routine sets no zero, keeps the spindle off, and stays in the area that is checked', () => {
  for (const xy of [true, false]) {
    const plan = P.sequence(start, xy);
    assert.ok(!/G10|G92|M3|M4/.test(plan.gcode));
    assert.equal(plan.gcode.match(/G38/g).length, plan.probes);
    assert.equal(plan.gcode.split('\n').pop(), 'G90');
    const area = P.area(start, xy);
    for (const m of plan.gcode.matchAll(/G53 G1 X(\S+) Y(\S+)/g)) {
      assert.ok(+m[1] >= area.min.x && +m[1] <= area.max.x && +m[2] >= area.min.y && +m[2] <= area.max.y);
    }
  }
});

test('zero for each corner of the stock, and for the spoilboard', () => {
  const stock = { x: 400, y: 300, z: 18 };
  const at = (origin, bed) => Object.values(P.zeroShift(origin, bed, stock));
  assert.deepEqual(at('front left'), [0, 0, 0]);
  assert.deepEqual(at('center'), [200, 150, 0]);
  assert.deepEqual(at('back right', true), [400, 300, -18]);
  assert.deepEqual(at('front center'), [200, 0, 0]);
  assert.deepEqual(at('left center'), [0, 150, 0]);
  assert.deepEqual(at('right center'), [400, 150, 0]);
  assert.equal(P.zeroShift('center', false, { x: NaN, y: 1 }), false);
  assert.ok(P.zeroShift('front left', false, { x: NaN, y: NaN, z: NaN }));
  assert.equal(P.setZero({ x: -999, y: -1101, z: -55 }, P.zeroShift('front left', false, {}), { x: -1000, y: -1100, z: -41 }), 'G21 G90\nG10 L20 P0 X-1 Y1 Z14');
  assert.equal(P.setZero({ z: -55 }, P.zeroShift('front left', false, {}), { x: 0, y: 0, z: -41 }), 'G21 G90\nG10 L20 P0 Z14');
});

test('refuses input that could crash the bit', () => {
  assert.equal(P.checkInputs(options), false);
  for (const bad of [{ bit: NaN }, { bit: 0 }, { bit: 25 }, { plate: { thickness: 1.5, edge: 10 } }, { plate: { thickness: 9, edge: NaN } }]) {
    assert.ok(P.checkInputs({ ...options, ...bad }));
  }
});
