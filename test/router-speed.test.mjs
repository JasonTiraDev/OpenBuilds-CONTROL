import test from 'node:test';
import assert from 'node:assert';
import load from './lib/load.mjs';

const { RouterSpeed } = load('routeroff/router-speed.js');
const line = gcode => RouterSpeed.startWithoutSpeed(gcode);

test('finds a router that starts without a speed', () => {
  assert.equal(line('G21\nM3\nG0 X1'), 2);
  assert.equal(line('M3 S0'), 1);
  assert.equal(line('M3 S1000\nM5\nS0\nM03'), 4);
  assert.equal(line('(S1000) M3'), 1);
  assert.equal(line('M3 ; S1000'), 1);
});

test('accepts a speed before or beside it', () => {
  assert.equal(line('M3 S1000'), 0);
  assert.equal(line('S12000\nG0 X0\nM3'), 0);
  assert.equal(line('s18000m3'), 0);
  assert.equal(line('M3 S1000\nM5\nM3'), 0);
  assert.equal(line('M30\nG1 X3\n$30=1000\n; M3\n(M3)'), 0);
});
