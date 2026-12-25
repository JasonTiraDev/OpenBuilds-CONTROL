const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const G = require('../app/wizards/jobcheck/gcode-analysis.js');

const near = (a, b, t = 0.02) => assert.ok(Math.abs(a - b) <= t, `${a} is not ${b}`);
const LEAD1515 = { $22: '1', $23: '3', $130: '1180', $131: '1270', $132: '90' };

// Same shape as the output of the OpenBuilds Vectric post processor
const vectric = `T1
G17
G21
G90
G0Z20.320
G0X0.000Y0.000
M3S18000
G4 P1.8
G0X10.000Y10.000Z3.810
G1Z-3.000F400.0
G1X200.000F2000.0
G0Z3.810
G0X500.000Y400.000
G1Z-3.000F400.0
G1X700.000F2000.0
G1Y600.000
G0Z3.810
M5`;

test('measures the cut, not the rapids', () => {
  const r = G.analyse('G21 G90\nG0 X-50 Y-50 Z20\nG0 X10 Y20\nG1 Z-6 F300\nG1 X110\nY70\nG0 Z20\nG0 X0 Y0');
  assert.deepEqual([r.cut.min.x, r.cut.min.y, r.cut.max.x, r.cut.max.y], [10, 20, 110, 70]);
  assert.equal(r.cut.min.z, -6);
  assert.equal(r.all.min.x, -50);
  assert.deepEqual([r.firstCut.x, r.firstCut.y], [10, 20]);
});

test('inches, relative moves and comments', () => {
  near(G.analyse('G20\nG0 X1 Y1 Z1\nG1 X2 Y3 F10').cut.max.y, 76.2);
  const r = G.analyse('G21 G90 (X999)\nG0 X10 Y10 ; X500\nG91\nG1 X5 F100\nG1 X5 Y5');
  assert.deepEqual([r.cut.max.x, r.cut.max.y], [20, 15]);
});

test('arcs that bulge past their end points', () => {
  let r = G.analyse('G21 G90\nG0 X0 Y0\nG2 X20 Y0 I10 J0 F500'); // over the top
  near(r.cut.max.y, 10); near(r.cut.min.y, 0);
  r = G.analyse('G21 G90\nG0 X0 Y0\nG3 X20 Y0 I10 J0 F500'); // underneath
  near(r.cut.min.y, -10); near(r.cut.max.y, 0);
  r = G.analyse('G21 G90\nG0 X0 Y0\nG2 X20 Y0 R10 F500');
  near(r.cut.max.y, 10);
  r = G.analyse('G21 G90\nG0 X0 Y0\nG3 X10 Y10 R-10 F500'); // long way around
  near(r.cut.max.x - r.cut.min.x, 20); near(r.cut.max.y - r.cut.min.y, 20);
  r = G.analyse('G21 G90\nG0 X10 Y0\nG2 I-10 F500'); // full circle
  near(r.cut.min.x, -10); near(r.cut.min.y, -10); near(r.cut.max.y, 10);
});

test('where X0 Y0 is', () => {
  const at = (x1, x2, y1, y2) => G.describeOrigin({ min: { x: x1, y: y1 }, max: { x: x2, y: y2 } });
  assert.equal(at(5, 400, 5, 300), 'front left');
  assert.equal(at(-200, 200, -150, 150), 'center');
  assert.equal(at(-400, -5, 5, 300), 'front right');
  assert.equal(at(5, 400, -300, -5), 'back left');
  assert.equal(at(900, 1000, 900, 1000), 'other');
});

test('fits the travel of a LEAD 1515', () => {
  const envelope = G.travelEnvelope(LEAD1515, 'grblHAL');
  const bounds = G.analyse(vectric).all;
  assert.deepEqual(G.checkTravel(bounds, { x: -1100, y: -1200, z: -50 }, envelope), []);
  const bad = G.checkTravel(bounds, { x: -500, y: -1200, z: -10 }, envelope);
  assert.deepEqual(bad.map(p => p.axis + p.side), ['xmax', 'zmax']);
  near(bad[0].by, 200); near(bad[1].by, 10.32);
  assert.equal(G.travelEnvelope({}, 'grblHAL'), false);
});

test('grblHAL that zeroes at the homing corner', () => {
  const envelope = G.travelEnvelope({ ...LEAD1515, $22: '9' }, 'grblHAL');
  assert.deepEqual([envelope.min.x, envelope.max.x, envelope.min.z, envelope.max.z], [0, 1180, -90, 0]);
});

test('files that change the zero point are flagged', () => {
  assert.equal(G.analyse('G92 X0\nG1 X5 Y5 F1').changesZero, true);
  assert.deepEqual(G.analyse('G55\nG1 X5 Y5 F1').wcs, ['G55']);
});

test('recovering a job repeats the whole interrupted line', () => {
  const lines = vectric.split('\n');
  const r = G.recoverJob(lines, 16, { machineZ: -10 }); // G1Y600, which starts at X700 Y400
  const out = r.gcode.split('\n');
  assert.equal(r.position, 'G0 X700 Y400');
  assert.equal(r.plunge, 'G1 Z-3 F250');
  assert.ok(out.indexOf('G53 G0 Z-10') < out.indexOf(r.position));
  assert.ok(out.indexOf('M3 S18000') < out.indexOf(r.plunge));
  assert.ok(out.includes('G17 G21 G90 F2000'));
  assert.deepEqual(out.slice(-3), ['G1Y600.000', 'G0Z3.810', 'M5']);
});

test('recovering between two cuts stays above the stock', () => {
  const r = G.recoverJob(vectric.split('\n'), 13, { machineZ: false });
  assert.equal(r.plunge, 'G1 Z3.81 F250');
  assert.equal(r.raise, 'G0 Z20.32');
});

test('recovering keeps inches, and modal moves', () => {
  const lines = 'G20 G90\nG0 Z0.5\nG0 X1 Y1\nM3 S1000\nG1 Z-0.1 F20\nX5\nY5\nX1'.split('\n');
  const r = G.recoverJob(lines, 7, { machineZ: -10 });
  const out = r.gcode.split('\n');
  assert.equal(r.position, 'G0 X5 Y1');
  assert.equal(r.raise, 'G53 G0 Z-0.3937');
  assert.deepEqual(out.slice(-3), ['G1', 'Y5', 'X1']);
});

test('recovering refuses what it cannot do safely', () => {
  assert.ok(G.recoverJob(vectric.split('\n'), 3, { machineZ: -10 }).error);
  assert.ok(G.recoverJob('G0 X0 Y0 Z0\nG1 X5 F1\nX6'.split('\n'), 3, { machineZ: false }).error);
});

test('sent lines are mapped to file lines', () => {
  // CONTROL sends $G after a mode like G21, and counts that too
  assert.equal(G.sentToLine(['; a', '', 'G21', '; b', 'G0 X1'], 2), 3);
  assert.equal(G.sentToLine(['; a', '', 'G21', '; b', 'G0 X1'], 3), 5);
});

test('loads as a global in the app window, which has a module object too', () => {
  const file = path.join(__dirname, '../app/wizards/jobcheck/gcode-analysis.js');
  const window = {};
  new Function('window', 'self', 'module', fs.readFileSync(file, 'utf8'))(window, window, { exports: {} });
  assert.equal(typeof window.GcodeAnalysis.analyse, 'function');
});

test('traces around the cut and back to the start', () => {
  const job = G.analyse(vectric);
  for (const shape of ['box', 'outline']) {
    const points = G.tracePoints(job, shape);
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    assert.deepEqual([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], [10, 10, 700, 600]);
    assert.deepEqual(points[0], points[points.length - 1]);
  }
});

function surfacing(settings) {
  const src = fs.readFileSync(path.join(__dirname, '../app/wizards/surfacing/surfacing.js'), 'utf8');
  let out = false;
  const $ = s => ({ val: () => settings[(s.match(/#(\w+)/) || [])[1]] });
  new Function('$', 'localStorage', 'editor', 'parseGcodeInWebWorker', 'printLog', 'console', 'Metro', 'loadedFileName',
    'var q;' + src + ';createSurfaceGcode();')($, { setItem() {} }, { session: { setValue: g => out = g } }, () => {}, () => {}, { log() {} }, { toast: { create() {} } }, '');
  return out;
}
const surface = { surfaceDiameter: '25.4', surfaceStepover: '40', surfaceFeedrate: '800', surfaceX: '1180', surfaceY: '1230', surfaceDepth: '1',
  surfaceFinalDepth: '2', surfaceRPM: '1000', surfaceCoolant: 'enabled', surfaceFraming: 'enabled', surfaceDirection: 'X' };

test('surfacing reaches all four edges, whatever the bit and stepover', () => {
  for (const surfaceDirection of ['X', 'Y']) for (const d of [22, 25.4, 50.8]) for (const s of [30, 40, 70, 100]) {
    const gcode = surfacing({ ...surface, surfaceDirection, surfaceDiameter: '' + d, surfaceStepover: '' + s, surfaceFraming: 'disabled' });
    const cut = G.analyse(gcode).cut;
    near(cut.min.x, d / 2); near(cut.max.x, 1180 - d / 2); near(cut.min.y, d / 2); near(cut.max.y, 1230 - d / 2);
    assert.equal(cut.min.z, -2);
    // no two neighbouring rows further apart than the stepover
    const letter = surfaceDirection == 'X' ? 'Y' : 'X';
    const rows = [...new Set([...gcode.matchAll(new RegExp('^G1 ' + letter + '([\\d.]+)$', 'gm'))].map(m => +m[1]))].sort((a, b) => a - b);
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i] - rows[i - 1] <= d * s / 100 + 0.001);
  }
});

test('surfacing refuses settings that made it hang', () => {
  assert.equal(surfacing({ ...surface, surfaceStepover: '0' }), false);
  assert.equal(surfacing({ ...surface, surfaceDepth: '0' }), false);
});
