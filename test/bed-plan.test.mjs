import test from 'node:test';
import assert from 'node:assert';
import load from './lib/load.mjs';

const { BedPlan: B } = load('jobcheck/gcode-analysis.js', 'bedcheck/bed-plan.js');

const envelope = { min: { x: -1180, y: -1270, z: -90 }, max: { x: 0, y: 0, z: 0 } };
const near = (a, b, by = 1e-6) => assert.ok(Math.abs(a - b) < by, a + ' is not ' + b);

test('level: neighbours follow each other, and the first point comes back', () => {
  for (const count of [2, 3, 4]) {
    const points = B.levelPoints(envelope, 60, count);
    assert.equal(points.length, count * count + 1);
    for (let i = 1; i < count * count; i++) {
      assert.equal(Math.abs(points[i].column - points[i - 1].column) + Math.abs(points[i].row - points[i - 1].row), 1);
    }
    assert.deepEqual([points[count * count].x, points[count * count].y], [points[0].x, points[0].y]);
    assert.ok(points.every(p => p.x >= -1120 && p.x <= -60 && p.y >= -1210 && p.y <= -60));
  }
});

test('level: separates tilt, unevenness and bad repeats', () => {
  for (const count of [2, 3, 4]) {
    const points = B.levelPoints(envelope, 60, count);
    const tilt = p => -70 + 0.6 * p.column / (count - 1) - 0.4 * p.row / (count - 1);
    const r = B.levelResult(points, points.map(tilt), count);
    near(r.right, 0.6);
    near(r.back, -0.4);
    near(r.uneven, 0);
    near(r.range, 1);
    near(Math.max(...r.relative), 0);
    assert.ok(r.trusted);
  }
  const points = B.levelPoints(envelope, 60, 3);
  const sag = points.map(p => p.column == 1 && p.row == 1 ? -70.5 : -70);
  const r = B.levelResult(points, sag, 3);
  near(r.right, 0);
  near(r.uneven, 0.5);
  sag[9] = -69.8;
  assert.equal(B.levelResult(points, sag, 3).trusted, false);
});

// The real geometry: a spindle that leans, an arm in its collet, and a plate somewhere on the bed
function contacts(points, target, arm, lean, reachDown) {
  const angle = { right: [1, 0], back: [0, 1], left: [-1, 0], front: [0, -1] };
  return points.map(p => {
    const [dx, dy] = angle[p.side];
    near(p.x + dx * arm, target.x); // the tip is always above the same place
    near(p.y + dy * arm, target.y);
    return target.z + reachDown - arm * (dx * lean.x + dy * lean.y);
  });
}

test('tram: finds the lean of the spindle, whatever the bed does', () => {
  for (const back of [true, false]) {
    for (const lean of [{ x: 0, y: 0 }, { x: 0.002, y: -0.001 }, { x: -0.004, y: 0.003 }]) {
      const points = B.tramPoints({ x: -600, y: -600 }, 100, back);
      assert.equal(points.length, back ? 5 : 4);
      assert.equal(points.some(p => p.side == 'back'), back);
      const r = B.tramResult(points, contacts(points, { x: -500, y: -600, z: -70 }, 100, lean, 40), 100);
      near(r.x, lean.x);
      near(r.y, lean.y);
      assert.ok(r.trusted);
    }
  }
  near(B.ridge(-0.002, 25), 0.05);
});

test('a reading cannot reach the bed when the plate is missing, and never starts the spindle', () => {
  const lowest = r => {
    let down = 0;
    for (const m of r.gcode.matchAll(/^(?:G38\.3|G0) Z(-?[\d.]+)/gm)) down += +m[1];
    return down;
  };
  // The plate is 9 mm thick, and the bit starts at least 5 mm above it
  assert.ok(5 + lowest(B.reading(-60, undefined, -5)) > -9);
  assert.ok(12 + lowest(B.reading(-60, -72, -5)) > -9 + 4);
  for (const r of [B.reading(-60, undefined, -5), B.reading(-60, -72, -5)]) {
    assert.ok(!/M3|M4|G10|G92/.test(r.gcode));
    assert.equal(r.gcode.match(/G38\.3/g).length, r.probes);
  }
  assert.match(B.reading(-7, undefined, -5).gcode, /G53 G0 Z-5$/);
});

test('does not trust contacts that make no sense', () => {
  assert.ok(B.height([]).error);
  assert.match(B.height([{ z: -70, ok: true }, { z: -70, ok: false }]).error, /not found/);
  assert.match(B.height([{ z: -70, ok: true }, { z: -70.5, ok: true }]).error, /apart/);
  assert.equal(B.height([{ z: -70, ok: true }, { z: -70.02, ok: true }]).z, -70.02);
});
