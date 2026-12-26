import test from 'node:test';
import assert from 'node:assert';
import load from './lib/load.mjs';

const { HolePlan: H, GcodeAnalysis: G } = load('jobcheck/gcode-analysis.js', 'resume/hole-plan.js');

const box = (x0, y0, x1, y1) => `G21 G90\nG0 X${x0} Y${y0} Z5\nG1 Z-3 F300\nG1 X${x1}\nY${y1}\nX${x0}\nY${y0}\nG0 Z5`;
const stock = { x0: 0, y0: 0, x1: 400, y1: 300 };
const options = { stock, inset: 12, keepOut: 9, zones: [] };
const gap = (gcode, p) => { // real distance to a cut
  const s = G.newState(); let best = Infinity;
  for (const line of gcode.split('\n')) {
    const m = G.step(s, line); if (!m || !m.type) continue;
    for (let t = 0; t <= 1; t += 0.001) best = Math.min(best, Math.hypot(m.from.x + (m.to.x - m.from.x) * t - p.x, m.from.y + (m.to.y - m.from.y) * t - p.y));
  }
  return best;
};

test('near both front corners when there is room', () => {
  const p = H.findPlaces(box(50, 50, 350, 250), options);
  assert.deepEqual([p.left.x, p.left.y, p.left.inJob], [12, 12, false]);
  assert.ok(p.right.x > 385 && p.right.x <= 388 && p.right.y == 12);
});

test('moves away from cuts, and never comes too close', () => {
  const job = box(5, 5, 100, 60);
  const p = H.findPlaces(job, options);
  assert.ok(!p.left.inJob);
  assert.ok(gap(job, p.left) >= 9 && gap(job, p.right) >= 9);
  const tight = box(8, 8, 392, 292); // only the inside is free
  const q = H.findPlaces(tight, options);
  assert.ok(q.left.inJob && gap(tight, q.left) >= 9);
});

test('stays out of clamps, and says so when nothing is free', () => {
  const clamp = { x0: -20, x1: 60, y0: -20, y1: 60 };
  const p = H.findPlaces(box(150, 100, 250, 200), { ...options, zones: [clamp] });
  assert.ok(p.left.x >= 60 || p.left.y >= 60);
  assert.equal(H.findPlaces(box(150, 100, 250, 200), { ...options, zones: [{ x0: -500, x1: 500, y0: -500, y1: 500 }] }).left, false);
});

test('stock lies where the origin says', () => {
  assert.deepEqual(H.stockRect({ x: 200, y: 150 }, { x: 400, y: 300 }), { x0: -200, y0: -150, x1: 200, y1: 150 });
});

test('drills to the depth, and no deeper', () => {
  const gcode = H.drill({ x: 12, y: 12 }, { top: -5, surface: 0, depth: 5, rpm: 12000 });
  const a = G.analyse(gcode);
  assert.equal(a.cut.min.z, -5);
  assert.deepEqual(gcode.match(/G1 Z\S+/g), ['G1 Z-2.000', 'G1 Z-4.000', 'G1 Z-5.000']);
  assert.match(gcode, /M5$/);
  assert.equal(G.analyse(H.drill({ x: 0, y: 0 }, { top: -5, surface: 18, depth: 4, rpm: 1 })).cut.min.z, 14);
});

test('tells a shift from a turn', () => {
  const holes = [{ x: 12, y: 12 }, { x: 388, y: 12 }];
  const shift = H.compare(holes, [{ x: 15, y: 11 }, { x: 391, y: 11 }]);
  assert.deepEqual([shift.x, shift.y, shift.turned], [3, -1, 0]);
  assert.ok(Math.abs(H.compare(holes, [{ x: 12, y: 12 }, { x: 388, y: 14 }]).turned - 2) < 0.01);
  assert.deepEqual(H.compare([holes[0]], [{ x: 13, y: 12 }]), { x: 1, y: 0, turned: 0, stretched: 0 });
});
