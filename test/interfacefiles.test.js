const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const I = require('../app/wizards/interface/interfacefiles.js');
const G = require('../app/wizards/jobcheck/gcode-analysis.js');

const dir = path.join(__dirname, '../app/wizards/interface');
const read = name => fs.readFileSync(path.join(dir, name), 'utf8');
const travel = { x: 1180, y: 1270, z: 90 };
const prepare = (gcode, options) => I.prepareJob(G, G.analyse(gcode), { travel, shape: 'box', ...options });
const job = 'G21 G90\nM3 S1000\nG0 Z5\nG0 X10 Y10\nG1 Z-2 F500\nG1 X100 Y60\nG0 Z5\nM5\n';

test('names fit the 8.3 format and tell the files apart', () => {
  assert.deepStrictEqual(I.usbNames('C:\\jobs\\Kitchen sign v2.final.nc'), { trace: 'KITCHE_T.NC', job: 'KITCHE_J.NC' });
  assert.deepStrictEqual(I.usbNames(''), { trace: 'JOB_T.NC', job: 'JOB_J.NC' });
  for (const name of ['../../x', 'é!', 'a b']) assert.ok(I.isJobFileName(I.usbNames(name).job));
  for (const name of ['../A_J.NC', 'A_J.NC.exe', 'a_j.nc', 'LEAD1515.SET']) assert.ok(!I.isJobFileName(name));
});

test('the trace homes first, keeps the spindle off and never lowers Z over the job', () => {
  const lines = prepare(job).trace.trim().split('\n');
  assert.deepStrictEqual(lines.slice(0, 2), ['M5', '$H']);
  const away = lines.indexOf('G0 X1 Y1 Z-1'); // 1 mm off the switches, front left and top
  assert.ok(away > 1 && lines[away + 1] === 'G90');
  assert.ok(!lines.slice(away + 1).some(l => /Z|M3|M4/.test(l)));
  assert.ok(prepare(job, { homeMask: '0' }).trace.includes('G0 X-1 Y-1 Z-1\n'));
});

test('the trace uses the work zero that the job uses', () => {
  assert.match(prepare('G55\n' + job).trace, /G90\nG55\nG1 X/);
});

test('jobs that cannot be traced or do not fit are not sent', () => {
  for (const bad of ['', job + 'M6 T2\n', 'G92 X0\n' + job, 'G54\n' + job + 'G55\nG1 X5\n', job + 'G1 X1300\n', job + 'G0 Z95\n']) {
    const result = prepare(bad);
    assert.ok(result.blockers.length, bad);
    assert.strictEqual(result.trace, false);
  }
  assert.ok(prepare(job, { travel: { x: '', y: 1, z: 1 } }).blockers.length);
});

test('a calibrated machine keeps its own steps/mm and travel, and nothing else changes', () => {
  const before = read('PROFILESHAL/LEAD1515.SET');
  const after = I.customiseProfile(before, { $100: '199.5', $131: '1262', $3: '7', $101: '', $102: '1;$20=0' });
  const changed = after.split('\n').filter((line, i) => line !== before.split('\n')[i]);
  assert.deepStrictEqual(changed, ['$100=199.5 ;X-axis steps per millimeter', '$131=1262 ;Y-axis maximum travel, millimeters']);
});

test('the X32 1515 profile switches soft limits on after homing and travel are set', () => {
  const lines = read('PROFILESHAL/LEAD1515.SET').split('\n');
  const on = lines.findIndex(l => l.startsWith('$20=1'));
  for (const key of ['$22=1', '$130=', '$131=', '$132=']) assert.ok(lines.findIndex(l => l.startsWith(key)) < on);
  assert.ok(!lines.slice(on + 1).some(l => l.startsWith('$20=')));
});

test('a measured plate thickness replaces the one Interface has built in', () => {
  for (const name of ['PROBEZ.PRB', 'PROBEXYZ.PRB']) {
    assert.match(I.customiseProbe(read('PROBE/' + name), '8.96'), /G10 P0 L20 Z8\.96 /);
    for (const bad of ['', undefined, '-2', '0', 'x']) assert.strictEqual(I.customiseProbe(read('PROBE/' + name), bad), read('PROBE/' + name));
  }
});

test('after homing, X and Y are never outside the soft limits because of rounding', () => {
  const values = text => Object.fromEntries(text.split('\n').map(l => l.match(/^(\$\d+)=([\d.]+)/)).filter(Boolean).map(m => [m[1], parseFloat(m[2])]));
  for (const steps of ['198.109', '199.5', '200', '197.333']) for (const travel of ['1270', '1262', '1255.55']) {
    const v = values(I.alignTravel(I.customiseProfile(read('PROFILESHAL/LEAD1515.SET'), { $101: steps, $131: travel })));
    const home = Math.round((v.$131 - v.$27) * v.$101) / v.$101;
    assert.ok(home <= v.$131 - v.$27 + 1e-6, steps + ' ' + travel);
    assert.ok(travel - v.$131 < 0.01 && v.$131 <= travel);
  }
  // Profiles without soft limits stay as they are
  assert.strictEqual(I.alignTravel(read('PROFILESHAL/LEAD1010.SET')), read('PROFILESHAL/LEAD1010.SET'));
});
