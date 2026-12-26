import test from 'node:test';
import assert from 'node:assert';
import load from './lib/load.mjs';

const { GuardAnalysis: A } = load('jobcheck/gcode-analysis.js', 'jobguard/guard-analysis.js');

const near = (a, b, t = 0.15) => assert.ok(Math.abs(a - b) <= t, `${a} is not ${b}`);
const clamp = { x: 100, y: 0, width: 20, height: 40, top: 15 };
const quarter = { type: 'flat', diameter: 6.35, flutes: 2 };
const eighth = { type: 'flat', diameter: 3.175, flutes: 2 };
const measure = (gcode, bit = quarter, surface = 0) => A.measureCuts(gcode, [{ line: 1, bit }], surface, undefined)[0];
const deepest = (r) => Math.max(...r.feeds.map((f) => Math.max(f.slot.depth || 0, f.side.depth || 0)));
const kinds = (list) => list.map((f) => f.kind + ':' + f.level);

test('a fast move across a clamp is found, a high one is not', () => {
  const job = (z) => `G21 G90\nG0 X0 Y0 Z${z}\nG0 X200\nG1 Z-1 F500\nG1 Y50`;
  const low = A.checkClamps(job(5), [clamp], 8);
  assert.equal(low.hits.length, 1);
  assert.equal(low.hits[0].line, 3);
  assert.equal(low.hits[0].rapid, true);
  assert.equal(A.checkClamps(job(30), [clamp], 8).hits.length, 0);
  assert.equal(A.checkClamps(job(16), [clamp], 8).hits.length, 1); // 1 mm above it is too close
});

test('the margin counts, and a sloped move uses the height above the clamp', () => {
  const past = 'G21 G90\nG0 X0 Y27 Z5\nG0 X200';
  assert.equal(A.checkClamps(past, [clamp], 8).hits.length, 1);
  assert.equal(A.checkClamps(past, [clamp], 6).hits.length, 0);
  assert.equal(A.checkClamps('G21 G90\nG0 X0 Y0 Z60\nG0 X200 Z0', [clamp], 0).hits.length, 0);
  assert.equal(A.checkClamps('G21 G90\nG0 X0 Y0 Z30\nG0 X200 Z0', [clamp], 0).hits.length, 1);
});

test('arcs and inches', () => {
  // Half circle from X0 to X200, bulging to Y100
  const zone = { x: 100, y: 100, width: 10, height: 10, top: 10 };
  assert.equal(A.checkClamps('G21 G90\nG0 X0 Y0 Z5\nG1 Z-1 F500\nG2 X200 Y0 I100 J0', [zone], 3).hits.length, 1);
  assert.equal(A.checkClamps('G20 G90\nG0 X0 Y0 Z0.2\nG0 X8', [clamp], 3).hits.length, 1);
});

test('G53 moves are followed, G28 is reported as unknown', () => {
  const offset = { x: -1000, y: -1000, z: -60 };
  const job = 'G21 G90\nG0 X0 Y0 Z5\nG53 G0 Z-5\nG0 X200';
  assert.equal(A.checkClamps(job, [clamp], 3, offset).hits.length, 0);
  const home = A.checkClamps('G21 G90\nG0 X0 Y0 Z5\nG28\nG0 X200 Y0 Z5', [clamp], 3, offset);
  assert.ok(home.unknown > 0);
});

test('the way to the start of the job depends on where the bit is', () => {
  const r = A.checkClamps('G21 G90\nG0 X200 Y0\nG0 Z5\nG1 Z-1 F100\nG1 X210', [clamp], 3);
  assert.equal(r.hits.length, 0);
  assert.equal(A.checkLeadIn(r.leadIn, { x: 0, y: 0, z: 5 }, [clamp], 3).length, 1);
  assert.equal(A.checkLeadIn(r.leadIn, { x: 0, y: 0, z: 50 }, [clamp], 3).length, 0);
  assert.equal(A.checkLeadIn(r.leadIn, { x: 200, y: 100, z: 5 }, [clamp], 3).length, 0);
});

test('tracing at one height', () => {
  const box = [{ x: 0, y: 0 }, { x: 200, y: 0 }];
  assert.equal(A.pathHits(box, 5, [clamp], 3).length, 1);
  assert.equal(A.pathHits(box, 40, [clamp], 3).length, 0);
});

const slot = (depths, x = 0) => depths.map((z) => `G0 X${x} Y0 Z5\nG1 Z${z} F300\nG1 X${x + 100} F1500\nG0 Z5`).join('\n');

test('depth of a pass is what is left, not the total depth', () => {
  const r = measure('G21 G90\nM3 S18000\n' + slot([-3, -6, -9]));
  near(deepest(r), 3);
  near(r.depth, 9);
});

test('straight to full depth somewhere else is seen', () => {
  // Levels are 3, 6 and 9, but at X200 it goes to 9 at once
  near(deepest(measure('G21 G90\nM3 S18000\n' + slot([-3, -6]) + '\n' + slot([-9], 200))), 9);
});

test('narrow passes and full slots are told apart', () => {
  let g = 'G21 G90\nM3 S18000\nG0 X0 Y0 Z5\nG1 Z-4 F300\nG1 X100 F1500\n';
  for (let i = 1; i < 6; i++) g += `G1 Y${i * 2}\nG1 X${i % 2 ? 0 : 100}\n`;
  const f = measure(g).feeds.find((e) => e.feed == 1500);
  near(f.slot.depth, 4);
  near(f.side.depth, 4);
});

test('a closed contour, a helix and very short moves', () => {
  const square = (z) => `G1 Z${z} F300\nG1 X50 F1500\nG1 Y50\nG1 X0\nG1 Y0\n`;
  near(deepest(measure('G21 G90\nM3 S18000\nG0 X0 Y0 Z5\n' + square(-2) + square(-4) + square(-6))), 2);
  let helix = 'G21 G90\nM3 S18000\nG0 X10 Y0 Z1\nG1 Z0 F300\n';
  for (let i = 1; i <= 6; i++) helix += `G3 X10 Y0 I-10 J0 Z${-i} F1000\n`;
  near(deepest(measure(helix)), 1, 0.4);
  let tiny = 'G21 G90\nM3 S18000\nG0 X0 Y0 Z5\nG1 Z-2 F300\n';
  for (let i = 1; i < 1000; i++) tiny += `G1 X${(i * 0.1).toFixed(2)} F1500\n`;
  near(deepest(measure(tiny)), 2);
});

test('going straight back along the same line at the next depth is a new pass', () => {
  const start = 'G21 G90\nM3 S18000\nG0 X0 Y0 Z5\n';
  const back = (depths, length = 100) => depths.map((z, i) => `G1 Z${z} F300\nG1 X${i % 2 ? 0 : length} F1000`).join('\n');
  for (const bit of [quarter, eighth]) {
    near(deepest(measure(start + back([-1, -2, -3, -4]), bit)), 1);
    near(deepest(measure(start + back([-1, -2, -3, -4], 15), bit)), 1);
    near(deepest(measure(start + back([-1, -2, -3]).replaceAll('G1 Z', 'G0 Z0.5\nG1 Z'), bit)), 1); // lifted in between
    near(deepest(measure(start + back([-1, -4]), bit)), 3); // a deep second pass is still seen
  }
  // Diagonal, and in short moves
  let g = start;
  for (let pass = 1; pass <= 3; pass++) {
    g += `G1 Z${-pass} F300\n`;
    for (let i = 1; i <= 100; i++) g += `G1 X${pass % 2 ? i / 2 : 50 - i / 2} Y${pass % 2 ? i / 2 : 50 - i / 2} F1000\n`;
  }
  near(deepest(measure(g)), 1);
  // Ramping down to and fro: never more than the 2 mm of two slopes
  assert.ok(deepest(measure(start + 'G1 Z0 F300\nG1 X50 Z-1 F1000\nG1 X0 Z-2\nG1 X50 Z-3\nG1 X0')) <= 2.15);
  // Back beside the last cut instead of over it: the new half is still as deep as it is
  near(deepest(measure(start + 'G1 Z-2 F300\nG1 X100 F1000\nG1 Y3\nG1 Z-4\nG1 X0')), 4);
});

test('spoilboard zero uses the thickness of the stock', () => {
  near(deepest(measure('G21 G90\nM3 S18000\nG0 X0 Y0 Z25\nG1 Z15 F300\nG1 X100 F1000', quarter, 18)), 3);
});

test('a fast move into uncut stock is found, into a cut slot is fine', () => {
  assert.equal(measure('G21 G90\nM3 S18000\nG0 X0 Y0 Z5\nG0 Z-3\nG1 X100 F1000').rapids, 1);
  assert.equal(measure('G21 G90\nM3 S18000\n' + slot([-3]) + '\nG0 X50 Y0 Z5\nG0 Z-2.9\nG1 Z-6 F300\nG1 X90 F1000').rapids, 0);
  assert.equal(measure('G21 G90\nM3 S18000\n' + slot([-3]) + '\nG0 X50 Y0\nG0 Z-2.9\nG0 Y40').rapids, 1);
});

test('usual settings pass, and settings that stall or burn do not', () => {
  const job = (feed, depth, plunge = 400) => measure(`G21 G90\nM3 S18000\nG0 X0 Y0 Z5\nG1 Z-${depth} F${plunge}\nG1 X100 F${feed}`);
  const judge = (r, m, bit = quarter, most = {}) => kinds(A.judge(r, bit, m, most));
  // 100 inch per minute, 1/8 inch deep in pine: what OpenBuilds staff use on their machine
  assert.deepEqual(judge(job(2540, 3.175), 'softwood'), []);
  assert.deepEqual(judge(job(1200, 3), 'plywood'), []);
  assert.deepEqual(judge(job(2540, 3.175, 200), 'aluminum'), ['depth:bad']);
  assert.deepEqual(judge(job(1500, 9), 'softwood'), ['depth:bad']);
  assert.deepEqual(judge(job(1500, 6), 'softwood'), ['depth:warn']);
  assert.deepEqual(judge(job(12000, 3), 'softwood'), ['fast:bad']);
  assert.deepEqual(judge(job(12000, 3), 'softwood', quarter, { xy: 2500 }), []); // the machine doesn't go that fast
  assert.deepEqual(judge(job(300, 3), 'softwood'), ['slow:warn']);
  assert.deepEqual(judge(job(1500, 3, 3000), 'softwood'), ['plunge:bad']);
  assert.deepEqual(judge(job(1500, 3), 'softwood', { ...quarter, cutLength: 2 }), ['length:bad']);
  // The dial of the router wins over the S in the file
  assert.deepEqual(judge(job(2540, 3), 'softwood', { ...eighth, rpm: 10000 }), ['fast:warn']);
});

test('an RPM that is too low to be true is pointed out', () => {
  const r = measure('G21 G90\nM3 S18000\nG0 X0 Y0 Z5\nG1 Z-1 F300\nG1 X100 F1500');
  assert.equal(kinds(A.judge(r, { ...quarter, rpm: 2500 }, 'softwood', {}))[0], 'lowrpm:warn');
  const low = (rpm, router) => A.judge(r, { ...quarter, rpm }, 'softwood', {}, router).find((f) => f.kind == 'lowrpm');
  const { dewalt, makita } = A.ROUTERS;
  assert.equal(low(12000), undefined); // no router chosen, so nothing is assumed about its lowest speed
  assert.equal(low(12000, makita), undefined);
  assert.equal(low(1800, dewalt).zero, true);
  assert.deepEqual([low(12000, dewalt).lowest, low(12000, dewalt).zero], [16000, false]); // 120000 makes no sense either
  for (const router of Object.values(A.ROUTERS)) {
    assert.deepEqual(router.rpm, [...router.rpm].sort((a, b) => a - b));
    for (const rpm of router.rpm) assert.equal(low(rpm, router), undefined);
  }
});

test('unknown spindle speed and missing feed are reported', () => {
  assert.deepEqual(kinds(A.judge(measure('G21 G90\nG0 X0 Y0 Z5\nG1 Z-2 F300\nG1 X100 F1500'), quarter, 'softwood', {})), ['rpm:warn']);
  assert.ok(kinds(A.judge(measure('G21 G90\nM3 S18000\nG0 X0 Y0 Z5\nG1 Z-2\nG1 X100'), quarter, 'softwood', {})).includes('nofeed:bad'));
});

test('each bit is measured with its own size, on the stock the other one left', () => {
  const gcode = 'G21 G90\nM3 S18000\nT1\n' + slot([-3]) + '\nM6 T2\n' + slot([-4]);
  const line = gcode.split('\n').indexOf('M6 T2') + 1;
  const r = A.measureCuts(gcode, [{ line: 1, bit: quarter }, { line, bit: eighth }], 0);
  near(deepest(r[0]), 3);
  near(deepest(r[1]), 1);
});

test('reads bit names from CAM software', () => {
  assert.deepEqual(A.readBitName('End Mill (0.25 inch)'), { type: 'flat', diameter: 6.35 });
  assert.deepEqual(A.readBitName('1/8" 2 flute upcut'), { type: 'flat', flutes: 2, diameter: 3.175 });
  assert.deepEqual(A.readBitName('V-Bit (60 deg 0.5")'), { type: 'v', angle: 60, diameter: 12.7 });
  assert.deepEqual(A.readBitName('Ball Nose 6 mm'), { type: 'ball', diameter: 6 });
  assert.deepEqual(A.readBitName(''), {});
});
