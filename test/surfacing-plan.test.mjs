import test from 'node:test';
import assert from 'node:assert';
import load from './lib/load.mjs';

const { SurfacingPlan: S } = load('surfacing/surfacing-plan.js');

const board = {
  surfaceDiameter: 38.1,
  surfaceStepover: 40,
  surfaceFeedrate: 2000,
  surfaceX: 300,
  surfaceY: 200,
  surfaceDepth: 1,
  surfaceFinalDepth: 2.5,
  surfaceRPM: 1000,
  surfaceCoolant: 'disabled',
  surfaceFraming: 'enabled',
  extendRadius: 'enabled',
  surfaceDirection: 'X'
};

const jobs = {
  'whole board': {},
  'rows along Y': { surfaceDirection: 'Y' },
  'inside the edges': { extendRadius: 'disabled' },
  'no framing, with coolant': { surfaceFraming: 'disabled', surfaceCoolant: 'enabled' },
  'even and odd rows': { surfaceY: 215 },
  'one row': { surfaceY: 38.1, extendRadius: 'disabled' },
  'short rows': { surfaceX: 45, extendRadius: 'disabled' },
  'only across': { surfaceX: 38.1, extendRadius: 'disabled' },
  'small bit': { surfaceDiameter: 6.35, surfaceX: 40, surfaceY: 20, surfaceDepth: 0.5, surfaceFinalDepth: 1 }
};

// The moves of a program: {rapid, feed, from, to}
function moves(gcode) {
  const position = { X: 0, Y: 0, Z: 50 };
  let feed = 0;
  const result = [];
  for (const line of gcode.split('\n').map(text => text.replace(/;.*/, '').trim())) {
    const words = [...line.matchAll(/([A-Z])(-?[\d.]+)/g)].map(match => [match[1], Number(match[2])]);
    if (!/^G[01]\b/.test(line)) continue;
    const from = { ...position };
    for (const [letter, value] of words) {
      if (letter in position) position[letter] = value;
      if (letter == 'F') feed = value;
    }
    result.push({ rapid: line.startsWith('G0'), feed, from, to: { ...position } });
  }
  return result;
}

// Cuts with a bit that has no edge in the middle. Returns the wood that was left, and the most that the middle ran into
function cut(job, hollow) {
  const size = 2;
  const pad = 40;
  const nx = Math.ceil((job.surfaceX + 2 * pad) / size);
  const ny = Math.ceil((job.surfaceY + 2 * pad) / size);
  const wood = new Float64Array(nx * ny);
  const radius = job.surfaceDiameter / 2;
  const stamp = [];
  const reach = Math.ceil(radius / size);
  for (let j = -reach; j <= reach; j++) {
    for (let i = -reach; i <= reach; i++) {
      const distance = Math.hypot(i, j) * size;
      if (distance <= radius) stamp.push([i, j, distance > radius * hollow]);
    }
  }
  let rubbing = 0;
  for (const move of moves(S.gcode(job))) {
    if (Math.min(move.from.Z, move.to.Z) > 0) continue;
    const length = Math.hypot(move.to.X - move.from.X, move.to.Y - move.from.Y, move.to.Z - move.from.Z);
    const steps = Math.max(Math.ceil(length / size), 1);
    for (let k = 1; k <= steps; k++) {
      const [x, y, z] = ['X', 'Y', 'Z'].map(axis => move.from[axis] + (move.to[axis] - move.from[axis]) * k / steps);
      const cx = Math.round((x + pad) / size);
      const cy = Math.round((y + pad) / size);
      for (const [i, j, cuts] of stamp) {
        const cell = (cy + j) * nx + cx + i;
        if (wood[cell] <= z) continue;
        if (cuts) wood[cell] = z;
        else rubbing = Math.max(rubbing, wood[cell] - z);
      }
    }
  }
  return { rubbing, height: (x, y) => wood[Math.round((y + pad) / size) * nx + Math.round((x + pad) / size)] };
}

for (const [name, change] of Object.entries(jobs)) {
  const job = { ...board, ...change };

  test('surfacing, ' + name + ': never straight down into the wood, and never outside the area', () => {
    assert.equal(S.problem(job), false);
    const inset = job.extendRadius == 'enabled' ? 0 : job.surfaceDiameter / 2;
    const levels = S.levels(job.surfaceDepth, job.surfaceFinalDepth);
    let surface = 0;
    let deepest = 0;
    for (const { rapid, feed, from, to } of moves(S.gcode(job))) {
      if (to.Z < 10) {
        for (const [axis, size] of [['X', job.surfaceX], ['Y', job.surfaceY]]) {
          assert.ok(to[axis] >= inset - 1e-3 && to[axis] <= size - inset + 1e-3, axis + to[axis]);
        }
      }
      if (rapid) {
        assert.ok(to.Z == 10 || from.Z == 10, 'no rapid moves near the wood');
        surface = deepest; // the next pass starts on what this one left
      } else {
        const down = from.Z - to.Z;
        const along = Math.hypot(to.X - from.X, to.Y - from.Y);
        if (!along) {
          assert.ok(to.Z >= surface + 1 - 1e-3, 'plunge to ' + to.Z + ' with wood at ' + surface);
          assert.ok(feed <= 300);
        } else {
          assert.ok(down >= 0 && down / along <= 1 / 400 + 1e-4, 'slope ' + down / along);
          assert.equal(feed, job.surfaceFeedrate);
        }
      }
      deepest = Math.min(deepest, to.Z);
    }
    assert.equal(deepest, -levels[levels.length - 1]);
  });

  test('surfacing, ' + name + ': a bit that is hollow in the middle leaves it flat', () => {
    const { rubbing, height } = cut(job, 0.6);
    assert.ok(rubbing < 0.13, 'the middle runs into ' + rubbing + ' mm of wood');
    const inset = job.extendRadius == 'enabled' ? 0 : job.surfaceDiameter / 2;
    for (let x = inset; x <= job.surfaceX - inset; x += 2) {
      for (let y = inset; y <= job.surfaceY - inset; y += 2) {
        assert.ok(height(x, y) < -job.surfaceFinalDepth + 0.13, 'wood left at ' + x + ', ' + y + ': ' + height(x, y));
      }
    }
  });
}

test('surfacing: depths of the passes', () => {
  assert.deepEqual(S.levels(1, 2.5), [1, 2, 2.5]);
  assert.deepEqual(S.levels(2, 2), [2]);
  assert.equal(S.levels(0.3, 0.9).length, 3);
  assert.equal(S.levels(0.1, 0.3)[2], 0.3);
});

test('surfacing: refuses numbers that cannot work', () => {
  for (const change of [{ surfaceDepth: 0 }, { surfaceDepth: -1 }, { surfaceFeedrate: NaN }, { surfaceStepover: 120 },
    { surfaceX: 30, extendRadius: 'disabled' }, { surfaceX: 10, surfaceY: 10 }, { surfaceRPM: NaN }]) {
    assert.ok(S.problem({ ...board, ...change }), JSON.stringify(change));
  }
});
