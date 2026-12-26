import test from 'node:test';
import assert from 'node:assert';
import load from './lib/load.mjs';

const { ResumePlan: R, GcodeAnalysis: G } = load('jobcheck/gcode-analysis.js', 'resume/resume-plan.js');

const lines = ['G21 G90', 'G0 X0 Y0 Z5', 'M3 S1000', 'G1 Z-1 F100', 'G1 X100', 'Y10', 'X0', 'Y20', 'X100', 'G2 X120 Y40 I0 J20', 'G0 Z5', 'M5'];

test('finds the line that the bit was on', () => {
  assert.deepEqual(R.findLine(lines, 30, 30, { x: 40, y: 10, z: -1 }), { line: 7, exact: true });
  assert.deepEqual(R.findLine(lines, 30, 30, { x: 60, y: 20, z: -1 }), { line: 9, exact: true });
  const a = -30 * Math.PI / 180; // halfway the arc around X100 Y40
  assert.equal(R.findLine(lines, 30, 30, { x: 100 + 20 * Math.cos(a), y: 40 + 20 * Math.sin(a), z: -1 }).exact, false); // not on this clockwise arc
  const b = 150 * Math.PI / 180;
  assert.equal(R.findLine(lines, 30, 30, { x: 100 + 20 * Math.cos(b), y: 40 + 20 * Math.sin(b), z: -1 }).line, 10);
});

test('same place twice: takes the first pass that can still be running', () => {
  const twice = ['G21 G90', 'G0 X0 Y0 Z-1', 'G1 X50 F500', 'X0', 'X50', 'X0'];
  assert.equal(R.findLine(twice, 20, 20, { x: 25, y: 0, z: -1 }).line, 3);
  assert.equal(R.findLine(twice, 6, 1, { x: 25, y: 0, z: -1 }).line, 5);
});

test('unknown position: goes back to the start of what the controller still had', () => {
  assert.deepEqual(R.findLine(lines, 12, 5, { x: 500, y: 500, z: 5 }), { line: G.sentToLine(lines, 7), exact: false });
});

test('resumes from a line, and a second stop still points to the original file', () => {
  const first = R.resume(lines, 7, -5);
  assert.deepEqual(first.start, { x: 100, y: 10, z: -1 });
  assert.match(first.gcode, /G53 G0 Z-5/);
  const ran = first.gcode.split('\n');
  assert.equal(ran[first.header], lines[6]);
  const found = R.findLine(ran, 99, 99, { x: 60, y: 20, z: -1 });
  assert.equal(R.originalLine(found.line, first), 9);
  assert.equal(R.originalLine(2, first), 7);
  assert.equal(R.originalLine(9, false), 9);
});

test('before the first cut it just starts again', () => {
  const again = R.resume(lines, 3, -5);
  assert.equal(again.line, 1);
  assert.equal(again.gcode, lines.join('\n'));
});

test('tells another file apart', () => {
  assert.notEqual(R.fingerprint('G0 X1'), R.fingerprint('G0 X2'));
});
