import test from 'node:test';
import assert from 'node:assert';
import load from './lib/load.mjs';

const { SquarePlan: S } = load('jobcheck/gcode-analysis.js', 'squarecheck/square-plan.js');

const envelope = { min: { x: -1180, y: -1270, z: -90 }, max: { x: 0, y: 0, z: 0 } };
const near = (a, b, by = 1e-6) => assert.ok(Math.abs(a - b) < by, a + ' is not ' + b);

// Where the marks end up on a machine with a crooked gantry. right: how far the right end is to the back, per mm of width
function measure(points, right, scale = 1, screwPlay = { x: 0, y: 0 }) {
  const angle = Math.asin(right);
  const marks = points.map(p => {
    const x = p.x * scale + screwPlay.x;
    const y = p.y * scale + screwPlay.y;
    return { x: x * Math.cos(angle), y: y + x * Math.sin(angle) };
  });
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  return [d(marks[0], marks[2]), d(marks[1], marks[3])];
}

test('corners: inside the travel, also on the way there', () => {
  const points = S.corners(envelope, 60, 5);
  assert.deepEqual(points.map(p => [p.x, p.y]), [[-1120, -1210], [-60, -1210], [-60, -60], [-1120, -60]]);
  for (const p of S.corners(envelope, 0, 5).map(S.approach)) assert.ok(p.x >= -1175 && p.y >= -1265);
  assert.deepEqual(S.corners(envelope, 500, 5), []);
  assert.deepEqual(S.corners(envelope, NaN, 5), []);
});

test('result: finds the side and the distance', () => {
  const points = S.corners(envelope, 60, 5);
  for (const right of [0.01, 0.002, -0.002, -0.01]) {
    const r = S.result(points, ...measure(points, right), 1400, 'tape');
    near(r.slope, right, 1e-6);
    near(r.move, Math.abs(right) * 1400, 1e-3);
    near(r.turns, r.move / 8);
    assert.equal(r.ahead, right > 0 ? 'right' : 'left');
    assert.equal(r.good, false);
    near(r.size, 0, 1e-6);
  }
  assert.equal(S.result(points, ...measure(points, 0), 1400, 'tape').good, true);
});

test('result: wrong steps per mm and even play in the screws do not look like a crooked gantry', () => {
  const points = S.corners(envelope, 60, 5);
  const r = S.result(points, ...measure(points, 0.002, 1.004, { x: -0.3, y: 0.2 }), 1400, 'tape');
  near(r.slope, 0.002, 1e-6);
  near(r.size, 0.004, 1e-6);
});

test('result: a reading error has the effect that it promises', () => {
  const points = S.corners(envelope, 60, 5);
  const [a, b] = measure(points, 0.002);
  const right = S.result(points, a, b, 1400, 'tape');
  near(Math.abs(S.result(points, a + 0.5, b, 1400, 'tape').move - right.move), right.uncertain, 0.01);
});

test('fromGap: the gap on a stick gives the same as both lengths', () => {
  const points = S.corners(envelope, 60, 5);
  for (const right of [0.004, -0.004]) {
    const [a, b] = measure(points, right);
    const d = S.fromGap(points, Math.abs(a - b), a > b ? 'right' : 'left');
    const r = S.result(points, d.toBackRight, d.toBackLeft, 1400, 'caliper');
    near(r.slope, right, 1e-6);
    assert.equal(r.ahead, right > 0 ? 'right' : 'left');
    near(r.uncertain, S.result(points, a, b, 1400, 'tape').uncertain * 0.4, 1e-6);
  }
  const even = S.fromGap(points, 0, '');
  near(S.result(points, even.toBackRight, even.toBackLeft, 1400, 'caliper').move, 0);
  const typo = S.fromGap(points, 47, 'left');
  assert.equal(S.result(points, typo.toBackRight, typo.toBackLeft, 1400, 'caliper').error, 'far');
});

test('result: refuses typing mistakes', () => {
  const points = S.corners(envelope, 60, 5);
  const [a, b] = measure(points, 0);
  assert.equal(S.result(points, a, NaN, 1400, 'tape').error, 'Enter both diagonals.');
  assert.equal(S.result(points, a + 36, b, 1400, 'tape').error, 'far');
  assert.equal(S.result(points, a / 25.4, b / 25.4, 1400, 'tape').error, 'far');
});

test('parseLength: decimals and fractions', () => {
  near(S.parseLength('1564.5'), 1564.5);
  near(S.parseLength(' 1564,5 mm'), 1564.5);
  near(S.parseLength('61 9/16'), 61.5625);
  near(S.parseLength('61-9/16"'), 61.5625);
  near(S.parseLength('9/16'), 0.5625);
  near(S.parseLength('61'), 61);
  for (const text of ['', 'abc', '61 9', '61 9/', '5 ft 2', '61 9/0', '1e3', '61.5 9/16', '-5']) assert.ok(isNaN(S.parseLength(text)), text);
});
