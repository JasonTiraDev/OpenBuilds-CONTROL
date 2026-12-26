import test from 'node:test';
import assert from 'node:assert';
import load from './lib/load.mjs';

const { BitPlan: B, GcodeAnalysis: G } = load('jobcheck/gcode-analysis.js', 'bitchange/bit-plan.js');

const job = `(T1 D=6.35 flat end mill)
(T2 D=12 60deg V-bit)
G90 G94
G17
G21
T1 M6
S18000 M3
G54
G0 X10 Y10
Z15
G1 Z-3 F300
X100 F1500
G0 Z15
M5
(Engrave (M6 stays in a comment)
M9
T2 M6
S12000 M3
X50 Y20
G1 Z-1 F200
Y60 F800
G0 Z15
M5
M30`;

test('splits at the bit changes, and names the bits', () => {
  const { parts } = B.split(job, -5);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts.map(p => [p.tool, p.name, p.line]), [[1, 'D=6.35 flat end mill', 1], [2, 'D=12 60deg V-bit', 17]]);
  parts.forEach(p => assert.equal(G.analyse(p.gcode).toolChanges, 0));
  assert.match(parts[0].gcode, /M5\nM9\nG90 G21 G53 G0 Z-5$/);
});

test('a later part starts with the state that the file expects', () => {
  const { parts } = B.split(job, -5);
  const lines = parts[1].gcode.split('\n');
  assert.deepEqual(lines.slice(0, 6), ['G54 G17 G21 G90', 'G90 G21 G53 G0 Z-5', 'G21 G0 X100 Y10', 'G0 Z15', 'G54 G17 G21 G90 F1500', 'G0']);
  const cut = G.analyse(parts[1].gcode).cut;
  assert.deepEqual([cut.min.x, cut.max.x, cut.min.y, cut.max.y, cut.min.z], [50, 50, 20, 60, -1]);
});

test('all cuts of the job are in the parts', () => {
  const whole = G.analyse(job).cut;
  const parts = B.split(job, -5).parts.map(p => G.analyse(p.gcode).cut);
  for (const axis of ['x', 'y', 'z']) {
    assert.equal(Math.min(...parts.map(c => c.min[axis])), whole.min[axis]);
    assert.equal(Math.max(...parts.map(c => c.max[axis])), whole.max[axis]);
  }
});

test('one bit: the job is left exactly as it is', () => {
  const single = 'T1\nG21 G90\nG0 X0 Y0 Z5\nM3 S1000\nG1 Z-1 F100\nX10\nM5';
  assert.equal(B.split(single, -5).parts[0].gcode, single);
  assert.equal(B.split('G21 G90\nT1 M6 (end mill)\nG0 X0 Y0 Z5\nG1 Z-1 F100\nX10\nG0 Z5\nT0 M6\nM30', -5).parts.length, 1);
});

test('same number is only the same bit if the name is the same too', () => {
  const twice = (a, b) => `G21 G90\n(Tool: ${a})\nT1 M6\nG0 X0 Y0 Z5\nG1 Z-1 F100\nX10\nG0 Z5\n(Tool: ${b})\nT1 M6\nG0 X20\nG1 Z-1\nX30\nG0 Z5`;
  assert.equal(B.split(twice('End Mill 6 mm', 'End Mill 6 mm'), -5).parts.length, 1);
  const { parts } = B.split(twice('End Mill 6 mm', 'V-Bit 60'), -5);
  assert.deepEqual(parts.map(p => p.name), ['End Mill 6 mm', 'V-Bit 60']);
  assert.equal(B.split(twice('', ''), -5).parts.length, 2);
});

test('inches, and a bit that was still down', () => {
  const inch = 'G20 G90\nT1 M6\nM3 S9000\nG0 X1 Y1 Z0.5\nG1 Z-0.1 F20\nX2\nT2 M6\nX3\nG0 Z0.5';
  const { parts } = B.split(inch, -5);
  assert.match(parts[1].gcode, /^G17 G21 G90\nG90 G21 G53 G0 Z-5\nM3 S9000\nG4 P3\nG20 G0 X2 Y1\nG17 G20 G90 F20\nG1\n/);
  assert.ok(B.split('G91\nG0 X1 Y1 Z1\nG1 Z-5 F10\nX5\nT2 M6\nX5', -5).error);
});

test('counts lines so that Recover Job finds its place in the whole file', () => {
  const { parts } = B.split(job, -5);
  const own = parts[1].gcode.split('\n');
  const sent = own.slice(0, own.indexOf('Y60 F800') + 1).reduce((n, l) => n + G.sentCount(l), 0);
  const line = G.sentToLine(job.split('\n'), parts[1].sentBefore + sent);
  assert.ok(Math.abs(line - 21) <= 1, String(line));
});

test('Z0 moves with the length of the bit', () => {
  assert.equal(B.newZero(-60, -50, -47), -57);
});

test('finds pauses that are not tool changes', () => {
  assert.deepEqual(B.pauses('G0 X0\nM0 (change bit)\nM00\nM05\nM10\n(M0)\nM1\nT1 M6'), [2, 3, 7]);
});
