import test from 'node:test';
import assert from 'node:assert';
import { createRouterGuard, resetLeavesRouterOn, OFF_DELAY, OFF_TIMEOUT, OFF_LINES } from '../src/routerGuard.js';

function setup(t, staysOn = true) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = { sent: [], results: [], canSend: true };
  const guard = createRouterGuard({
    send: lines => { calls.sent.push(lines); lines.forEach(line => guard.sent(line)); },
    canSend: () => calls.canSend,
    staysOn: () => staysOn,
    onResult: off => calls.results.push(off),
  });
  const line = gcode => { guard.sent(gcode); guard.accepted(gcode); };
  const start = () => { line('M3 S1000'); guard.report('<Run|MPos:0,0,0|FS:0,1000|Ov:100,100,100|A:S>'); };
  return { guard, calls, line, start, later: ms => t.mock.timers.tick(ms) };
}

test('only the firmware with the bug leaves the router on', () => {
  const x32 = { driver: 'ESP32', driverVersion: '230501', spindleFlags: '1' };
  assert.equal(resetLeavesRouterOn(x32), true);
  assert.equal(resetLeavesRouterOn({ ...x32, spindleFlags: undefined }), true);
  assert.equal(resetLeavesRouterOn({ ...x32, spindleFlags: '3' }), false);
  assert.equal(resetLeavesRouterOn({ ...x32, driverVersion: '230511' }), false);
  assert.equal(resetLeavesRouterOn({ ...x32, driverVersion: '230429' }), false);
  assert.equal(resetLeavesRouterOn({ ...x32, driver: 'STM32F407' }), false);
  assert.equal(resetLeavesRouterOn({}), false);
});

test('switches the router off after a reset', t => {
  const { guard, calls, start, later } = setup(t);
  start();
  guard.reset(1);
  assert.equal(guard.isOn(), true);
  later(OFF_DELAY);
  assert.deepEqual(calls.sent, [OFF_LINES]);
  OFF_LINES.forEach(line => guard.accepted(line));
  assert.deepEqual(calls.results, [true]);
  assert.equal(guard.isOn(), false);
  later(OFF_TIMEOUT);
  assert.deepEqual(calls.results, [true]);
});

test('a second reset on the way starts it again', t => {
  const { guard, calls, start, later } = setup(t);
  start();
  guard.reset(1);
  later(OFF_DELAY);
  guard.accepted('$X');
  guard.accepted('M3 S0');
  guard.reset(0);
  later(OFF_DELAY);
  assert.equal(calls.sent.length, 2);
  OFF_LINES.forEach(line => guard.accepted(line));
  assert.deepEqual(calls.results, [true]);
});

test('never starts a router that was not seen running', t => {
  const { guard, calls, line, later } = setup(t);
  guard.sent('M3 S1000'); // still waits in the controller
  guard.reset(1);
  later(OFF_TIMEOUT);
  assert.deepEqual(calls.sent, []);
  assert.deepEqual(calls.results, [false]);
  // ... until somebody asks for it, because this M5 does nothing by itself
  line('M5');
  assert.equal(calls.sent.length, 1);
});

test('nothing happens if the router was off, or the firmware switches it off', t => {
  const { guard, calls, line, start, later } = setup(t);
  start();
  line('M5');
  guard.reset(1);
  later(OFF_TIMEOUT);
  assert.equal(guard.isOn(), false);
  assert.deepEqual([calls.sent, calls.results], [[], []]);
});

test('other firmware only forgets the router', t => {
  const { guard, calls, start, later } = setup(t, false);
  start();
  guard.reset(1);
  later(OFF_TIMEOUT);
  assert.equal(guard.isOn(), false);
  assert.deepEqual([calls.sent, calls.results], [[], []]);
});

test('warns after an emergency stop, without an answer, or if it cannot send', t => {
  const { guard, calls, start, later } = setup(t);
  start();
  guard.reset(10);
  later(OFF_TIMEOUT);
  assert.deepEqual([calls.sent, calls.results], [[], [false]]);
  guard.closed();
  start();
  guard.reset(1);
  later(OFF_DELAY);
  later(OFF_TIMEOUT);
  assert.deepEqual(calls.results, [false, false]);
  guard.closed();
  start();
  calls.canSend = false;
  guard.reset(1);
  later(OFF_DELAY);
  assert.deepEqual(calls.results, [false, false, false]);
  assert.equal(calls.sent.length, 1);
});

test('an M5 that waits in the controller does not count yet', t => {
  const { guard, calls, start, later } = setup(t);
  start();
  guard.sent('M5');
  guard.reset(1);
  later(OFF_DELAY);
  assert.equal(calls.sent.length, 1);
});

test('a report between the stop and the reset does not count', t => {
  const { guard, calls, start, later } = setup(t);
  start();
  guard.stopping();
  guard.report('<Alarm|MPos:0,0,0|FS:0,0|A:>');
  guard.reset(3);
  later(OFF_DELAY);
  assert.equal(calls.sent.length, 1);
});

test('works again when the router is started after a failure', t => {
  const { guard, calls, start, line, later } = setup(t);
  guard.sent('M3 S1000');
  guard.reset(1);
  assert.deepEqual(calls.results, [false]);
  start();
  line('M5');
  assert.equal(guard.isOn(), false);
  start();
  guard.reset(0);
  later(OFF_DELAY);
  assert.deepEqual([calls.sent.length, calls.results], [1, [false]]);
});
